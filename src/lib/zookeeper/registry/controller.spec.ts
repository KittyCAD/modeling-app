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
import * as projectFiles from '@src/lib/projectSession/projectFiles'
import type { ZDSProject } from '@src/lib/projectSession'
import { createProjectOperations } from '@src/lib/projectSession/projectOperations'
import { createProjectForTest } from '@src/lib/projectTestUtils'
import { createZookeeperSessionController } from '@src/lib/zookeeper/registry/controller'
import { ControllableSetupWebSocket } from '@src/lib/zookeeper/testUtils'
import {
  isMlCopilotUserRequest,
  ZOOKEEPER_MAX_MESSAGE_BYTES,
  ZookeeperManagerStates,
} from '@src/lib/zookeeper/zookeeperManagerMachine'
import { buildModelingMachineInput } from '@src/unitTestUtils'

async function setupSession() {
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
  const openProject = {
    projectIORefSignal: signal(project),
    executingEditor: signal(kclManager),
    executingFileEntry: signal(mainFile),
  } satisfies Pick<
    ZDSProject,
    'projectIORefSignal' | 'executingEditor' | 'executingFileEntry'
  >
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
    kclManager,
    project: activeProject,
    projectId: undefined,
    projectReference: project,
    session: {
      refreshProject: vi.fn(),
      openFile: vi.fn(),
      storageFor: vi.fn(),
    },
    projectOperations: createProjectOperations({
      operations,
      wasm: async () => wasmInstance,
    }),
  })

  return {
    controller,
    scheduler,
    operations,
    initialCode,
    savedCode,
    activeProject,
    mainFile,
  }
}

async function openSocket() {
  await vi.waitFor(() =>
    expect(ControllableSetupWebSocket.instances).toHaveLength(1)
  )
  const [socket] = ControllableSetupWebSocket.instances
  socket.open()
  await expect
    .poll(() => socket.sentPayloads)
    .toContain(JSON.stringify({ type: 'list_modes' }))
  return socket
}

it.each([
  ['attachment', 0, ZOOKEEPER_MAX_MESSAGE_BYTES + 1, 'plan.pdf'],
  ['project file', ZOOKEEPER_MAX_MESSAGE_BYTES + 1, 0, 'parts/base.step'],
  ['combined files', ZOOKEEPER_MAX_MESSAGE_BYTES - 1, 2, 'plan.pdf'],
  [
    'files at the limit before encoding',
    1,
    ZOOKEEPER_MAX_MESSAGE_BYTES - 1,
    'plan.pdf',
  ],
] as const)(
  'preserves the oversized prompt before expanding %s',
  async (_, projectSize, attachmentSize, name) => {
    const { controller, scheduler } = await setupSession()
    const data = new Blob(['a'])
    const attachment = new File(['b'], 'plan.pdf')
    vi.spyOn(data, 'size', 'get').mockReturnValue(projectSize)
    vi.spyOn(attachment, 'size', 'get').mockReturnValue(attachmentSize)
    const readProject = vi.spyOn(data, 'arrayBuffer')
    const readAttachment = vi.spyOn(attachment, 'arrayBuffer')
    vi.spyOn(projectFiles, 'collectProjectFiles').mockResolvedValueOnce([
      { type: 'other', relPath: 'parts/base.step', data },
    ])

    try {
      controller.sendOrQueue('Inspect this part', 'edit', [attachment])
      const socket = await openSocket()
      const send = vi.spyOn(socket, 'send')
      socket.receive({
        conversation_id: {
          conversation_id: '12902000-0000-4000-8000-000000000092',
        },
      })
      await expect
        .poll(() => controller.queue.value[0]?.sizeError ?? '')
        .toContain(name)
      expect(readProject).not.toHaveBeenCalled()
      expect(readAttachment).not.toHaveBeenCalled()
      expect(send).not.toHaveBeenCalled()

      const [draft] = controller.queue.value
      expect(draft.attachments).toEqual([attachment])
      controller.removeQueued(draft.id)
      controller.sendOrQueue(draft.text, draft.mode, [])
      await waitFor(
        controller.actor,
        (state) => state.context.awaitingResponse,
        { timeout: 5000 }
      )
      expect(send).toHaveBeenCalledOnce()
      expect(
        controller.actor.getSnapshot().context.conversation?.exchanges.at(-1)
          ?.request
      ).toMatchObject({
        content: 'Inspect this part',
        mode: 'edit',
      })
    } finally {
      vi.restoreAllMocks()
      await controller.dispose()
      vi.unstubAllGlobals()
      await scheduler.dispose()
    }
  }
)

it('sends saved KCL with a Projects follow-up after leaving the editor', async () => {
  const {
    controller,
    scheduler,
    operations,
    initialCode,
    savedCode,
    activeProject,
    mainFile,
  } = await setupSession()
  try {
    const conversationId = '12902000-0000-4000-8000-000000000092'
    controller.sendOrQueue('Make 20 cubes', undefined, [])
    const socket = await openSocket()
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
    socket.receive({ conversation_id: { conversation_id: conversationId } })
    await waitFor(controller.actor, (state) => state.context.awaitingResponse, {
      timeout: 5_000,
    })
    expect(sentPrompts).toEqual([
      { text: 'Make 20 cubes', mainFile: initialCode },
    ])

    // Leaving the editor keeps its last source in the session's project context.
    activeProject.value = undefined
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
})
