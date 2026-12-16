import { signal } from '@preact/signals-core'
import { decode } from '@msgpack/msgpack'
import { createTwoFilesPatch } from 'diff'
import { expect, it, vi } from 'vitest'
import { waitFor } from 'xstate'
import type { BillingRegistryService } from '@src/lib/billing/registry/contract'
import { readTextFile } from '@src/lib/fileSystem/readTextFile'
import { createFileOperationsScheduler } from '@src/lib/fileSystem/scheduler'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { createMemoryFileSystem } from '@src/lib/fs-zds/memory'
import nodefs from '@src/lib/fs-zds/nodefs'
import type { ZDSProject } from '@src/lib/projectSession'
import { createProjectOperations } from '@src/lib/projectSession/projectOperations'
import { createProjectForTest } from '@src/lib/projectTestUtils'
import { createZookeeperSessionController } from '@src/lib/zookeeper/registry/controller'
import { ControllableSetupWebSocket } from '@src/lib/zookeeper/testUtils'
import {
  isMlCopilotUserRequest,
  ZookeeperManagerStates,
} from '@src/lib/zookeeper/zookeeperManagerMachine'
import { buildModelingMachineInput } from '@src/unitTestUtils'

it('sends saved KCL with a Projects follow-up after leaving the editor', () =>
  exerciseBackgroundEdit(false))

it('sends updated KCL with a queued follow-up when another Workspace chat is open', () =>
  exerciseBackgroundEdit(true))

async function exerciseBackgroundEdit(scoped: boolean) {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  const fs = createMemoryFileSystem(nodefs.impl)
  const path = fs.resolve('/projects/bracket')
  const mainFile = {
    path: fs.join(path, 'main.kcl'),
    name: 'main.kcl',
    children: null,
  }
  const project = createProjectForTest(path, {
    name: 'bracket',
    default_file: mainFile.path,
    children: [mainFile],
    kcl_file_count: 1,
    cloudProjectId: '12902000-0000-4000-8000-000000000091',
  })
  const initialCode = '@settings(kclVersion = 3.0)\ncubeCount = 0\n'
  const savedCode = '@settings(kclVersion = 3.0)\ncubeCount = 20\n'
  await fs.mkdir(path, { recursive: true })
  await fs.writeFile(mainFile.path, new TextEncoder().encode(initialCode))

  const { kclManager, wasmInstance } = await buildModelingMachineInput()
  kclManager.path = mainFile.path
  kclManager.updateCodeEditor(initialCode, { shouldWriteToDisk: false })
  const savedRevision = vi.fn<() => string | undefined>(() => undefined)
  const openProject: Pick<
    ZDSProject,
    | 'path'
    | 'files'
    | 'editors'
    | 'projectIORefSignal'
    | 'executingEditor'
    | 'executingFileEntry'
  > = {
    path,
    files: [kclManager],
    editors: new Map([[signal(mainFile.path), kclManager]]),
    projectIORefSignal: signal(project),
    executingEditor: signal(kclManager),
    executingFileEntry: signal(mainFile),
  }
  const activeProject = signal<ZDSProject | undefined>(
    openProject as ZDSProject
  )
  const scheduler = createFileOperationsScheduler(fs)
  const operations = scheduler.operations
  const billing: Pick<BillingRegistryService, 'send'> = { send: vi.fn() }
  ControllableSetupWebSocket.instances = []
  vi.stubGlobal('WebSocket', ControllableSetupWebSocket)
  const controller = createZookeeperSessionController({
    apiToken: 'test-token',
    billing: billing as BillingRegistryService,
    conversationStore: {
      readHistory: async () => [],
      saveProjectConversationId: async () => undefined,
    },
    fileOperations: operations,
    projectId: undefined,
    projectReference: project,
    ...(scoped
      ? {
          projectHost: {
            isDetached: () => !activeProject.value,
            identity: () => activeProject.value,
            project: () => activeProject.value?.projectIORefSignal.value,
            activeEditor: () => activeProject.value?.executingEditor.value,
            activeFile: () => activeProject.value?.executingFileEntry.value,
            activeSource: () => undefined,
            reloadFiles: vi.fn(),
          },
          session: { refreshProject: vi.fn(async () => undefined) },
          refreshCloudStorage: vi.fn(),
        }
      : {
          kclManager,
          project: activeProject,
          session: {
            refreshProject: vi.fn(),
            openFile: vi.fn(),
            storageFor: vi.fn(),
          },
        }),
    projectOperations: createProjectOperations({
      operations,
      wasm: async () => wasmInstance,
    }),
  })

  try {
    const conversationId = '12902000-0000-4000-8000-000000000092'
    controller.sendOrQueue('Make 20 cubes', undefined, [])
    await vi.waitFor(() =>
      expect(ControllableSetupWebSocket.instances).toHaveLength(1)
    )
    const [socket] = ControllableSetupWebSocket.instances
    socket.open()
    await expect
      .poll(() => socket.sentPayloads)
      .toContain(JSON.stringify({ type: 'list_modes' }))
    const sentPrompts: Array<{ text: string; mainFile: string }> = []
    vi.spyOn(socket, 'send').mockImplementation(
      (payload: string | Uint8Array) => {
        if (typeof payload === 'string') return
        const request = decode(payload)
        if (!isMlCopilotUserRequest(request)) return
        sentPrompts.push({
          text: request.content,
          mainFile: new TextDecoder().decode(
            Uint8Array.from(request.current_files?.['main.kcl'] ?? [])
          ),
        })
      }
    )
    socket.receive({
      conversation_id: {
        conversation_id: conversationId,
        cloud_project_save: true,
      },
    })
    await waitFor(controller.actor, (state) => state.context.awaitingResponse, {
      timeout: 5_000,
    })
    expect(sentPrompts).toEqual([
      { text: 'Make 20 cubes', mainFile: initialCode },
    ])

    if (scoped) controller.sendOrQueue('Add one more cube', undefined, [])
    // Leaving the editor keeps its last source in the session's project context.
    activeProject.value = undefined
    savedRevision.mockReturnValue('2')
    socket.receive({
      tool_output: {
        result: {
          type: 'edit_kcl_code',
          status_code: 200,
          outputs: { 'main.kcl': savedCode },
          zookeeper_edit_patch: {
            run_id: '12902000-0000-4000-8000-000000000093',
            changed_files: [
              {
                path: 'main.kcl',
                status: 'modified',
                diff: createTwoFilesPatch(
                  'a/main.kcl',
                  'b/main.kcl',
                  initialCode,
                  savedCode
                ),
              },
            ],
          },
        },
      },
    })
    await expect
      .poll(() => readTextFile(operations, mainFile.path))
      .toBe(savedCode)
    socket.receive({ end_of_stream: { whole_response: 'I made 20 cubes.' } })
    if (!scoped) {
      await waitFor(
        controller.actor,
        (state) =>
          state.matches(ZookeeperManagerStates.Ready) &&
          !state.context.awaitingResponse,
        { timeout: 5_000 }
      )

      expect(
        controller.runConversationAction(conversationId, {
          type: 'prompt',
          prompt: 'Add one more cube',
        })
      ).toBeUndefined()
    }
    await waitFor(controller.actor, (state) => state.context.awaitingResponse, {
      timeout: 5_000,
    })
    expect(sentPrompts).toEqual([
      { text: 'Make 20 cubes', mainFile: initialCode },
      { text: 'Add one more cube', mainFile: savedCode },
    ])
  } finally {
    await controller.dispose()
    vi.unstubAllGlobals()
    await scheduler.dispose()
  }
}
