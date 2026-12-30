import { partialFixture } from '@src/test-setup/partialFixture'
import { createModelingEditor } from '@src/lib/kcl/modeling/document'
import { provide, Registry } from 'plankton'
import editorsExtension from '@src/lib/editors/registry'
import { editorsService } from '@src/lib/editors/registry/contract'
import { requireSuccess } from '@src/lib/editors/testViews'
import saveExtension from '@src/lib/save/registry'
import { editorSaveService } from '@src/lib/save/registry/contract'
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
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { createProjectOperations } from '@src/lib/projectSession/projectOperations'
import { createProjectForTest } from '@src/lib/projectTestUtils'
import {
  createProjectHistory,
  projectHistoryService,
} from '@src/lib/projectSession/next/history'
import { createExchangeRecorder } from '@src/lib/zookeeper/exchangeHistory'
import { openingEdits } from '@src/lib/zookeeper/openingEdits'
import { createZookeeperSessionController } from '@src/lib/zookeeper/registry/controller'
import { ControllableSetupWebSocket } from '@src/lib/zookeeper/testUtils'
import {
  isMlCopilotUserRequest,
  ZookeeperManagerStates,
} from '@src/lib/zookeeper/zookeeperManagerMachine'
import { buildModelingMachineInput } from '@src/unitTestUtils'

it('undoes the whole reply from project history after Zookeeper creates an import', () =>
  exerciseEdit('multi-file'))

it('sends saved KCL with a Projects follow-up after leaving the editor', () =>
  exerciseEdit('projects'))

it('sends updated KCL with a queued follow-up when another Workspace chat is open', () =>
  exerciseEdit('detached'))

it('shows edits and sends the saved KCL when Modeling opens mid-response', () =>
  exerciseEdit('opening'))

it('updates a clean document before a queued follow-up without a Modeling view', () =>
  exerciseEdit('source'))

it('keeps a saved edit when the Modeling view closes during project refresh', () =>
  exerciseEdit('closing'))

it('reads the project tree once when Modeling edits a non-entry file', () =>
  exerciseEdit('non-entry'))

it('keeps unsaved typing when a Zookeeper write completes', () =>
  exerciseEdit('typing'))

it('keeps newer typing in a bound Modeling view when a Zookeeper write completes', () =>
  exerciseEdit('model-typing'))

it.each(['cloud', 'cloud-workspace'] as const)(
  'uses the saved revision and ignores late tool results in a %s chat',
  exerciseEdit
)

async function exerciseEdit(
  scenario:
    | 'multi-file'
    | 'cloud'
    | 'cloud-workspace'
    | 'projects'
    | 'detached'
    | 'opening'
    | 'source'
    | 'typing'
    | 'closing'
    | 'non-entry'
    | 'model-typing'
) {
  const scoped = scenario !== 'projects' && scenario !== 'cloud'
  const cloud = scenario === 'cloud' || scenario === 'cloud-workspace'
  const background = scenario === 'projects' || scenario === 'detached'
  const typing = scenario === 'typing' || scenario === 'model-typing'
  const bound =
    scenario === 'closing' ||
    scenario === 'model-typing' ||
    scenario === 'non-entry'

  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  const fs = createMemoryFileSystem(nodefs.impl)
  const path = fs.resolve('/projects/bracket')
  const mainFile = {
    path: fs.join(path, 'main.kcl'),
    name: 'main.kcl',
    children: null,
  }
  const entry =
    scenario === 'non-entry'
      ? { path: fs.join(path, 'index.kcl'), name: 'index.kcl', children: null }
      : mainFile
  const children = entry === mainFile ? [mainFile] : [mainFile, entry]
  const project = createProjectForTest(path, {
    name: 'bracket',
    default_file: entry.path,
    children,
    kcl_file_count: children.length,
    cloudProjectId: cloud ? '12902000-0000-4000-8000-000000000091' : undefined,
  })
  const initialCode = '@settings(kclVersion = 3.0)\ncubeCount = 0\n'
  const savedCode = '@settings(kclVersion = 3.0)\ncubeCount = 20\n'
  await fs.mkdir(path, { recursive: true })
  await fs.writeFile(mainFile.path, new TextEncoder().encode(initialCode))
  if (entry !== mainFile) await fs.writeFile(entry.path, new Uint8Array())

  const { kclManager, wasmInstance } = await buildModelingMachineInput()
  kclManager.path = mainFile.path
  kclManager.source.updateCodeEditor(initialCode, { shouldWriteToDisk: false })
  const editor = Object.assign(createModelingEditor(kclManager, kclManager), {
    wasmInstancePromise: kclManager.wasmInstancePromise,
    hasUnsavedLocalChanges: () => false,
    flushWriteToFile: vi.fn(async () => true),
    synchronizeCurrentEditorAfterDirectGlobalReplay: vi.fn(),
    stopExecutionForProjectSwitch: vi.fn(),
    dispatchEvent: vi.fn(),
    adoptStorageSnapshot: vi.fn(),
    execution: partialFixture<
      NonNullable<ZDSProject['executingEditor']['value']>['execution']
    >({}),
    writingPromise: signal(null),
    getPendingFileCode: () => undefined,
  })
  const scheduler = createFileOperationsScheduler(fs)
  const operations = scheduler.operations
  const projects = createProjectSessionService(operations)
  const opening = projects.openProject({
    contents: { name: project.name, path, children },
    metadata: { title: project.name, readWriteAccess: true },
  })
  const history = createProjectHistory(opening.signal)
  const registry = new Registry()
  await registry.configure([
    provide(projectSessionService, projects),
    provide(projectHistoryService, { forSession: () => history }),
    editorsExtension,
    saveExtension,
  ])
  const editors = registry.required(editorsService)
  const saving = registry.required(editorSaveService)
  const document = requireSuccess(
    editors.openEditor(mainFile.path, initialCode)
  )
  document.subscribe((update) => {
    if (update.docChanged)
      kclManager.source.updateCodeEditor(update.state.doc.toString(), {
        shouldWriteToDisk: false,
      })
  })
  const model = signal(background || bound ? editor : undefined)
  const refreshProject = vi.fn(async () => {
    if (scenario === 'closing') {
      model.value = undefined
    }
    return undefined
  })
  const savedRevision = () => (cloud ? '3' : undefined)
  const refresh = vi.fn()
  const openProject = {
    path,
    files: [kclManager],
    editors: new Map([[signal(mainFile.path), editor]]),
    projectIORefSignal: signal(project),
    executingEditor: signal(editor),
    executingFileEntry: signal(mainFile),
  }
  const activeProject = signal<ZDSProject | undefined>(
    partialFixture<ZDSProject>(openProject)
  )
  const typed = 'cubeCount = 7\n'
  const projectOperations = createProjectOperations({
    operations,
    wasm: async () => wasmInstance,
    batch: (_, write) => {
      if (typing) {
        document.dispatch({
          changes: { from: 0, to: document.state.doc.length, insert: typed },
        })
        if (bound) {
          kclManager.source.updateCodeEditor(typed, {
            shouldWriteToDisk: false,
          })
        }
      }
      return write(operations)
    },
  })
  const billing: Pick<BillingRegistryService, 'send'> = { send: vi.fn() }
  ControllableSetupWebSocket.instances = []
  vi.stubGlobal('WebSocket', ControllableSetupWebSocket)
  const controller = createZookeeperSessionController({
    apiToken: 'test-token',
    billing: billing as BillingRegistryService,
    conversationStore: {
      readHistory: async () => ({ ids: [], resumeId: undefined }),
      clearActiveConversation: async () => undefined,
      saveProjectConversationId: async () => undefined,
    },
    fileOperations: operations,
    projectId: undefined,
    projectReference: project,
    ...(scoped
      ? {
          projectOperations: openingEdits(
            opening,
            projectOperations,
            editors,
            saving,
            createExchangeRecorder({
              opening,
              history,
              files: operations,
              operations: projectOperations,
              editors,
              saving,
              refresh: refreshProject,
            })
          ),
          refreshOpening: refreshProject,
          projectHost: {
            isDetached: () => !activeProject.value,
            identity: () => activeProject.value,
            project: () => activeProject.value?.projectIORefSignal.value,
            activeEditor: () => activeProject.value && model.value,
            documents: () => ({ editors: editors.editors.peek(), saving }),
            activeFile: () => activeProject.value?.executingFileEntry.value,
            activeSource: () =>
              activeProject.value && {
                file: mainFile,
                code: document.contents.value,
              },
          },
          savedRevision,
        }
      : {
          projectOperations,
          kclManager: editor,
          project: activeProject,
          session: {
            refreshProject: vi.fn(),
            openFile: vi.fn(),
            storageFor: vi.fn().mockReturnValue({ savedRevision, refresh }),
          },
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
    let cloudRequest: unknown
    vi.spyOn(socket, 'send').mockImplementation(
      (payload: string | Uint8Array) => {
        if (typeof payload === 'string') return
        const request = decode(payload)
        if (!isMlCopilotUserRequest(request)) return
        if (cloud) cloudRequest = request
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
    if (scoped && !cloud)
      controller.sendOrQueue('Add one more cube', undefined, [])
    if (background) activeProject.value = undefined
    if (scenario === 'opening') model.value = editor
    const receiveEdit = (before: string, after: string) =>
      socket.receive({
        tool_output: {
          result: {
            type: 'edit_kcl_code',
            status_code: 200,
            outputs:
              scenario === 'multi-file'
                ? { 'main.kcl': after, 'part.kcl': 'height = 3' }
                : { 'main.kcl': after },
            zookeeper_edit_patch: {
              run_id: '12902000-0000-4000-8000-000000000093',
              changed_files: [
                ...(scenario === 'multi-file'
                  ? [
                      {
                        path: 'part.kcl',
                        status: 'created',
                        contents: 'height = 3',
                      },
                    ]
                  : []),
                {
                  path: 'main.kcl',
                  status: 'modified',
                  diff: createTwoFilesPatch(
                    'a/main.kcl',
                    'b/main.kcl',
                    before,
                    after
                  ),
                },
              ],
            },
          },
        },
      })
    if (cloud) {
      for (const type of ['cloud_project_saved', 'project_write_file']) {
        socket.receive({
          tool_output: {
            result: {
              type,
              call_id: type,
              project_id: `cloud:${project.cloudProjectId}`,
              ok: true,
              output: { id: project.cloudProjectId, revision: '2' },
            },
          },
        })
      }
      receiveEdit(initialCode, savedCode)
      socket.receive({ end_of_stream: { whole_response: 'Done.' } })
      await waitFor(
        controller.actor,
        (state) => !state.context.awaitingResponse
      )
      await controller.waitForProjectEdits()
      expect(await readTextFile(operations, mainFile.path)).toBe(initialCode)
      expect(document.contents.peek()).toBe(initialCode)
      expect(kclManager.code).toBe(initialCode)
      expect(refresh).not.toHaveBeenCalled()
      expect(refreshProject).not.toHaveBeenCalled()
      expect(cloudRequest).toMatchObject({
        cloud_project: {
          project_id: `cloud:${project.cloudProjectId}`,
          expected_revision: '3',
        },
      })
      expect(cloudRequest).not.toHaveProperty('current_files')
      return
    }
    expect(sentPrompts).toEqual([
      { text: 'Make 20 cubes', mainFile: initialCode },
    ])
    if (scenario === 'opening') {
      const intermediate = 'cubeCount = 10\n'
      receiveEdit(initialCode, intermediate)
      receiveEdit(intermediate, savedCode)
    } else {
      receiveEdit(initialCode, savedCode)
    }
    if (bound) {
      await vi.waitFor(() => expect(refreshProject).toHaveBeenCalled())
      expect(kclManager.code).toBe(typing ? typed : savedCode)
      expect(document.contents.peek()).toBe(typing ? typed : savedCode)
      expect(saving.state(document).peek().dirty).toBe(typing)
    }
    socket.receive({ end_of_stream: { whole_response: 'I made 20 cubes.' } })
    await expect
      .poll(() => readTextFile(operations, mainFile.path))
      .toBe(savedCode)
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
    await expect.poll(() => sentPrompts).toHaveLength(2)
    if (scoped)
      expect(refreshProject).toHaveBeenCalledTimes(
        scenario === 'opening' ? 2 : 1
      )
    if (scenario === 'opening') expect(kclManager.code).toBe(savedCode)
    const expected = typing ? typed : savedCode
    if (!background) {
      expect(document.contents.peek()).toBe(expected)
      expect(saving.state(document).peek().dirty).toBe(typing)
    }
    expect(sentPrompts).toEqual([
      { text: 'Make 20 cubes', mainFile: initialCode },
      { text: 'Add one more cube', mainFile: expected },
    ])
    if (scenario === 'multi-file') {
      const part = fs.join(path, 'part.kcl')
      expect(document.undo()).toBe(false)
      expect(await history.run('undo')).toBe(true)
      expect(document.contents.peek()).toBe(initialCode)
      await expect(readTextFile(operations, part)).rejects.toThrow()
      expect(await history.run('redo')).toBe(true)
      expect(document.contents.peek()).toBe(savedCode)
      expect(await readTextFile(operations, part)).toBe('height = 3')
    }
    if (
      scenario === 'closing' ||
      scenario === 'source' ||
      scenario === 'non-entry'
    ) {
      expect(document.undo()).toBe(true)
      expect(document.contents.peek()).toBe(initialCode)
      expect(document.redo()).toBe(true)
      expect(document.contents.peek()).toBe(savedCode)
    }
  } finally {
    await controller.dispose()
    vi.unstubAllGlobals()
    projects.closeProject()
    await registry.dispose()
    await scheduler.dispose()
  }
}
