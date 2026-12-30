import type { KclManager } from '@src/lang/KclManager'
import { isSavedResult } from '@src/lib/zookeeper/simulation/run'
import { createProjectForTest } from '@src/lib/projectTestUtils'
import { createEditorDocument } from '@src/lib/editors/document'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { projectRouteFile } from '@src/lib/projectSession/next/routeEditor'
import { resolveNavigation } from '@src/lib/workspaces/navigation'
import { createWorkspaceTabs } from '@src/lib/workspaces/tabs'
import { chatDestination } from '@src/lib/zookeeper/registry/chatNavigation'
import { createProjectConnections } from '@src/lib/zookeeper/registry/projectConnections'
import { listProjectConversations } from '@src/lib/zookeeper/registry/projectConversations'
import { ProjectWriteLocks } from '@src/lib/zookeeper/projectWriteLocks'
import type { ClientCommandTransport } from '@src/lib/zookeeper/clientCommands'
import { createNotifications } from '@src/lib/notifications/notifications'
import { createFileOperationsScheduler } from '@src/lib/fileSystem/scheduler'
import fsZds, { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { createMemoryFileSystem } from '@src/lib/fs-zds/memory'
import { posix } from 'node:path'
import { waitFor } from '@testing-library/react'
import { signal, type Signal } from '@preact/signals-core'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import { createConversationCatalog } from '@src/lib/zookeeper/conversationCatalog'
import {
  makeProjectZookeeperConversationStore,
  type ZookeeperConversationStore,
} from '@src/lib/zookeeper/zookeeperConversationStore'
import type * as ZookeeperManagerMachineModule from '@src/lib/zookeeper/zookeeperManagerMachine'
import type { ZookeeperManagerActor } from '@src/lib/zookeeper/zookeeperManagerMachine'
import type { BulkFileWriteProgress } from '@src/lib/zookeeper/projectFiles'
import type * as ProjectFilesModule from '@src/lib/projectSession/projectFiles'
import { encodeLegacyProjectFiles } from '@src/lib/zookeeper/registry/legacy/currentFiles'
import { S } from '@src/machines/utils'
import {
  ControllableSetupWebSocket,
  encodeReplayMessage,
} from '@src/lib/zookeeper/testUtils'
import { createActor } from 'xstate'
import { decode } from '@msgpack/msgpack'
import toast from 'react-hot-toast'
import { NIL as uuidNIL } from 'uuid'
import {
  afterEach,
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'

const managerMocks = vi.hoisted(() => ({
  create: vi.fn(),
  stop: vi.fn(),
}))

const projectFilesMocks = vi.hoisted(() => ({
  collect: vi.fn(),
}))

interface FileProcessorInputs {
  isBackground: () => boolean
  isEditorCurrent: () => boolean
  getProject: () => Project | undefined
  onQueueIdle: () => void
}

const workerMocks = vi.hoisted(() => ({
  histories: [] as Array<{
    dispose: ReturnType<typeof vi.fn>
    finishPending: ReturnType<typeof vi.fn>
    handleActorSnapshot: ReturnType<typeof vi.fn>
    reset: ReturnType<typeof vi.fn>
  }>,
  processors: [] as Array<{
    inputs: FileProcessorInputs
    hasPendingRequests: boolean
    awaitingEditHistory: boolean
    fileWriteProgress: Signal<BulkFileWriteProgress | undefined>
    onQueueIdle: () => void
    dispose: ReturnType<typeof vi.fn>
    handleActorSnapshot: ReturnType<typeof vi.fn>
    reset: ReturnType<typeof vi.fn>
  }>,
}))

vi.mock('@src/lib/wasm_lib_wrapper', () => ({}))

vi.mock(
  '@src/lib/zookeeper/zookeeperManagerMachine',
  async (importOriginal) => ({
    ...(await importOriginal<typeof ZookeeperManagerMachineModule>()),
    createZookeeperManagerActor: managerMocks.create,
    stopZookeeperManagerActor: managerMocks.stop,
  })
)

vi.mock('@src/lib/projectSession/projectFiles', async (importOriginal) => ({
  ...(await importOriginal<typeof ProjectFilesModule>()),
  collectProjectFiles: projectFilesMocks.collect,
}))

vi.mock('@src/lib/zookeeper/registry/legacy/ZookeeperEditPatchHistory', () => ({
  ZookeeperEditPatchHistory: class MockZookeeperEditPatchHistory {
    readonly dispose = vi.fn()
    readonly finishPending = vi.fn()
    readonly handleActorSnapshot = vi.fn()
    readonly reset = vi.fn()

    constructor() {
      workerMocks.histories.push(this)
    }
  },
}))

vi.mock(
  '@src/lib/zookeeper/registry/legacy/ZookeeperFileRequestProcessor',
  () => ({
    ZookeeperFileRequestProcessor: class MockZookeeperFileRequestProcessor {
      hasPendingRequests = false
      awaitingEditHistory = false
      readonly fileWriteProgress = signal<BulkFileWriteProgress | undefined>(
        undefined
      )
      readonly onQueueIdle: () => void
      readonly dispose = vi.fn(async () => undefined)
      readonly handleActorSnapshot = vi.fn()
      readonly recheckLatestEdits = vi.fn()
      readonly reset = vi.fn(async () => undefined)

      readonly inputs: FileProcessorInputs

      constructor(deps: FileProcessorInputs) {
        this.inputs = deps
        this.onQueueIdle = deps.onQueueIdle
        workerMocks.processors.push(this)
      }
    },
  })
)

import type { ZDSProject } from '@src/lib/projectSession'
import { BillingTransition } from '@src/lib/billing'
import type { Project } from '@src/lib/project'
import {
  createZookeeperSessionController,
  hasStartedConversation,
  type ZookeeperSessionController,
  type LegacyZookeeperSessionControllerDependencies,
} from '@src/lib/zookeeper/registry/controller'
import {
  ZOOKEEPER_REPLAY_PAGE_TIMEOUT_MS,
  ZOOKEEPER_RESUME_SUPERSEDED_CLOSE_CODE,
  zookeeperManagerMachine,
  ZookeeperManagerStates,
  ZookeeperManagerTransitions,
} from '@src/lib/zookeeper/zookeeperManagerMachine'
import { zookeeperPromptRunningSignal } from '@src/lib/zookeeper/zookeeperPromptState'
import {
  KCL_MIGRATION_PROMPT,
  recordMigrationRestoreCandidate,
} from '@src/lib/zookeeper/kclMigrationRestore'

type TestState =
  | 'other'
  | 'await'
  | 'ready'
  | 'ready-await'
  | 'wait-for-continue-check'

type ActorSnapshot = ReturnType<ZookeeperManagerActor['getSnapshot']>
type SnapshotContext = ActorSnapshot['context']

function createSnapshot(
  state: TestState,
  context: Partial<SnapshotContext> = {}
): ActorSnapshot {
  return {
    context: {
      abruptlyClosed: false,
      awaitingResponse: false,
      conversation: undefined,
      conversationId: undefined,
      lastMessageId: undefined,
      lastMessageType: undefined,
      setupFailed: false,
      ...context,
    },
    matches: (expected: unknown) => {
      if (typeof expected === 'object' && expected !== null) {
        const request = (expected as { ready?: { request?: string } }).ready
          ?.request
        return (
          request !== ZookeeperManagerTransitions.MessageSend &&
          state === 'ready-await'
        )
      }
      if (expected === S.Await) {
        return state === 'await'
      }
      if (expected === ZookeeperManagerStates.Ready) {
        return state === 'ready' || state === 'ready-await'
      }
      if (expected === ZookeeperManagerStates.WaitForContinueCheck) {
        return state === 'wait-for-continue-check'
      }
      return false
    },
    value: state === 'await' ? S.Await : state,
  } as ActorSnapshot
}

class TestActor {
  private listeners = new Set<(snapshot: ActorSnapshot) => void>()
  private snapshot = createSnapshot('other')

  readonly send = vi.fn()

  get listenerCount() {
    return this.listeners.size
  }

  getSnapshot = () => this.snapshot

  subscribe = (listener: (snapshot: ActorSnapshot) => void) => {
    this.listeners.add(listener)
    return {
      unsubscribe: () => {
        this.listeners.delete(listener)
      },
    }
  }

  setSnapshot(state: TestState, context: Partial<SnapshotContext> = {}) {
    this.snapshot = createSnapshot(state, context)
  }

  emit(state: TestState, context: Partial<SnapshotContext> = {}) {
    this.setSnapshot(state, context)
    for (const listener of [...this.listeners]) {
      listener(this.snapshot)
    }
  }
}

const projectId = '24d8709c-8d07-4855-9357-f20d7d35a499'
const projectPath = '/projects/bracket'
const interruptedConversation = {
  exchanges: [
    {
      request: {
        type: 'user',
        content: 'finish the bracket',
        correlation_id: 'original',
      },
      responses: [],
      deltasAggregated: '',
    },
  ],
} as SnapshotContext['conversation']

function createHarness({
  actorState = 'other',
  actorContext,
  apiToken = 'initial-token',
  initialProjectId = projectId,
  initialConversationId,
  resumeConversationId,
  storeGet = Promise.resolve(undefined),
  savedHistory,
  projectStore,
  canResumeConversation,
  cloudProjectId,
  clientCommands,
  scoped = false,
  source,
}: {
  actorState?: TestState
  actorContext?: Partial<SnapshotContext>
  apiToken?: string
  initialProjectId?: string | null
  initialConversationId?: string | null
  resumeConversationId?: string
  storeGet?: Promise<string | undefined>
  savedHistory?: readonly string[]
  projectStore?: ZookeeperConversationStore
  canResumeConversation?: LegacyZookeeperSessionControllerDependencies['canResumeConversation']
  cloudProjectId?: string
  clientCommands?: ClientCommandTransport
  scoped?: boolean
  source?: {
    file: { path: string; name: string; children: null }
    code: string
    isBinary?: boolean
  }
} = {}) {
  const actor = new TestActor()
  actor.setSnapshot(actorState, actorContext)
  managerMocks.create.mockReturnValue(actor)

  const billingSend = vi.fn()
  const showNotification = vi.fn()
  const { notifications } = createNotifications({
    show: showNotification,
    dismiss: vi.fn(),
  })
  const conversationStore: ZookeeperConversationStore = {
    readHistory: vi.fn(() =>
      storeGet.then((resumeId) => ({
        ids: savedHistory ?? (resumeId ? [resumeId] : []),
        resumeId,
      }))
    ),
    clearActiveConversation: vi.fn().mockResolvedValue(undefined),
    saveProjectConversationId: vi.fn().mockResolvedValue(undefined),
  }
  const project: Project = createProjectForTest(projectPath, {
    default_file: `${projectPath}/main.kcl`,
    kcl_file_count: 1,
    name: 'bracket',
    projectId: initialProjectId ?? undefined,
    cloudProjectId,
  })
  const loaderFile = {
    children: [],
    name: 'main.kcl',
    path: `${projectPath}/main.kcl`,
  }
  const kclManager = {
    artifactGraph: new Map(),
    code: 'cube = startSketchOn(XY)',
    engineApiCallId: 'engine-call-id',
    fileNames: {},
    currentSelections: null,
    prepareSelectionReferences: async () => async () => [],
    clearModelSelection: vi.fn(),
    refreshAfterEdit: vi.fn(),
    deferFileReload: () => () => {},
    path: loaderFile.path,
    wasmInstancePromise: Promise.resolve({}),
    get wasmInstance(): never {
      throw new Error('Attempted to get wasmInstance before initialization')
    },
  }
  const dirty = vi.fn(() => false)
  const readFile = vi.fn(async (_path: string) =>
    new TextEncoder().encode(source?.code ?? kclManager.code)
  )
  const savedRevision = vi.fn<() => string | undefined>(() => undefined)
  const executingEditor = signal<typeof kclManager | undefined>(
    scoped ? undefined : kclManager
  )
  const reloadFiles = vi.fn(async () => undefined)
  const zdsProject = {
    path: projectPath,
    files: [loaderFile],
    editors: new Map([
      [
        loaderFile.path,
        {
          path: loaderFile.path,
          flushWriteToFile: vi.fn(async () => true),
          synchronizeCurrentEditorAfterDirectGlobalReplay: vi.fn(),
          hasUnsavedLocalChanges: dirty,
          writingPromise: signal(undefined),
          getPendingFileCode: () => undefined,
        },
      ],
    ]),
    executingEditor,
    reloadFilesFromStorage: reloadFiles,
    executingFileEntry: signal(loaderFile),
    projectIORefSignal: signal(project),
  } as unknown as ZDSProject
  const projectSignal = signal<ZDSProject | undefined>(zdsProject)
  const dependencies = {
    apiToken,
    billing: { send: billingSend },
    notifications: signal(notifications),
    conversationStore: projectStore ?? conversationStore,
    canResumeConversation,
    fileOperations: {
      readFile,
      exists: vi.fn(async () => true),
    },
    kclManager,
    project: projectSignal,
    projectId: initialProjectId ?? undefined,
    projectReference: project,
    session: {
      refreshProject: vi.fn(),
      openFile: vi.fn(),
      storageFor: () => ({
        savedRevision,
        writeAvailability: signal({ writable: true }),
      }),
    },
    projectOperations: { applyEdits: vi.fn(async () => undefined) },
  } as unknown as LegacyZookeeperSessionControllerDependencies
  const controller = createZookeeperSessionController(
    scoped
      ? {
          ...dependencies,
          background: undefined,
          initialConversationId,
          resumeConversationId,
          clientCommands,
          refreshOpening: reloadFiles,
          projectHost: {
            isDetached: () => !projectSignal.value,
            identity: () => projectSignal.value,
            project: () => projectSignal.value?.projectIORefSignal.value,
            activeSource: () => source,
            activeEditor: () =>
              executingEditor.value as unknown as KclManager | undefined,
            activeFile: () =>
              executingEditor.value && {
                ...loaderFile,
                path: executingEditor.value.path,
              },
          },
          savedRevision,
        }
      : dependencies
  )
  activeControllers.add(controller)

  return {
    actor,
    dirty,
    dependencies,
    readFile,
    savedRevision,
    applyEdits: dependencies.projectOperations.applyEdits,
    reloadFiles,
    billingSend,
    showNotification,
    controller,
    conversationStore,
    executingEditor,
    kclManager,
    project,
    projectSignal,
    zdsProject,
  }
}

function sentEvents(actor: TestActor, type: string) {
  return actor.send.mock.calls
    .map(([event]) => event)
    .filter((event) => event.type === type)
}

async function flushPromises() {
  await Promise.resolve()
  await Promise.resolve()
}

const activeControllers = new Set<ZookeeperSessionController>()
let online = true

describe('Zookeeper session controller', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    workerMocks.histories.length = 0
    workerMocks.processors.length = 0
    projectFilesMocks.collect.mockResolvedValue([])
    online = true
    vi.spyOn(window.navigator, 'onLine', 'get').mockImplementation(() => online)
  })

  afterEach(async () => {
    await Promise.all(
      Array.from(activeControllers, (controller) => controller.dispose())
    )
    activeControllers.clear()
    // Every real send can change which migration is restorable, even
    // when the test only switches tabs while collecting the files.
    localStorage.removeItem(
      `zookeeper.migrationRestoreCandidate.${projectPath}`
    )
    zookeeperPromptRunningSignal.value = false
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  const reply = (text: string) => ({
    responses: [{ end_of_stream: { whole_response: text } }],
    deltasAggregated: text,
  })
  const failure = {
    responses: [{ error: { detail: 'Private error' } }],
    deltasAggregated: 'Partial reply',
  }
  const completion = reply('Partial edits may remain.')
  const failedMigration = {
    ...completion,
    migrationRequestId: 'migration-1',
    responses: [...failure.responses, ...completion.responses],
  }
  const failed = [
    'Your prompt failed. Open the chat for details.',
    {
      kind: 'error',
      message: 'Zookeeper prompt failed in bracket. Open the chat for details.',
    },
  ] as const

  const complete = {
    kind: 'success',
    message: 'Zookeeper finished a prompt in bracket.',
  }
  it.each([
    [reply('  Updated\n  bracket.kcl. '), 'Updated bracket.kcl.', complete],
    [
      reply('Which edge?'),
      'Which edge?',
      { kind: 'info', message: 'Zookeeper requested input in bracket.' },
    ],
    [
      reply('a'.repeat(196) + '👍🏽abcd'),
      'a'.repeat(196) + '👍🏽...',
      complete,
    ],
    [reply('  '), 'Your prompt is complete.', complete],
    [failure, ...failed],
    [failedMigration, ...failed],
  ] as const)(
    'notifies once when a running prompt finishes (#%#)',
    (exchange, body, entry) => {
      const { actor, controller, showNotification } = createHarness()
      const result: Partial<SnapshotContext> = {
        conversationId: 'chat',
        conversation: { exchanges: [exchange] },
      }
      actor.emit('ready', result)
      expect(showNotification).not.toHaveBeenCalled()

      actor.emit('ready', { awaitingResponse: true })
      actor.emit('ready', result)
      actor.emit('ready', result)
      actor.emit('ready', { awaitingResponse: true })
      controller.cancel()
      actor.emit('ready', result)
      expect(showNotification).toHaveBeenCalledExactlyOnceWith(
        expect.any(String),
        entry.kind,
        entry.message,
        { toast: false, push: { desktop: { title: 'Zookeeper', body } } }
      )
    }
  )

  it('finishes a detached edit against its own project before binding the reopened editor', async () => {
    const h = createHarness({ scoped: true })
    h.executingEditor.value = h.kclManager
    await flushPromises()
    const processor = workerMocks.processors.at(-1)!
    expect(processor.inputs.isEditorCurrent()).toBe(true)
    h.actor.emit('other', { awaitingResponse: true })
    h.projectSignal.value = undefined
    h.executingEditor.value = undefined
    expect(h.controller.hasPendingWork.value).toBe(true)
    expect(processor.inputs.getProject()).toBe(h.project)
    expect(processor.inputs.isBackground()).toBe(true)
    expect(processor.inputs.isEditorCurrent()).toBe(false)

    processor.hasPendingRequests = true
    h.actor.emit('ready-await')
    expect(h.controller.hasPendingWork.value).toBe(true)
    h.projectSignal.value = h.zdsProject
    h.executingEditor.value = Object.create(h.kclManager)
    expect(processor.inputs.isEditorCurrent()).toBe(false)
    expect(processor.dispose).not.toHaveBeenCalled()
    processor.hasPendingRequests = false
    processor.onQueueIdle()
    await flushPromises()

    expect(h.controller.hasPendingWork.value).toBe(false)
    expect(processor.dispose).toHaveBeenCalledOnce()
    const reopened = workerMocks.processors.at(-1)!
    expect(reopened.inputs.isBackground()).toBe(false)
    expect(reopened.inputs.isEditorCurrent()).toBe(true)
  })

  it('reads the queued file from storage after leaving the project', async () => {
    const h = createHarness({
      scoped: true,
      actorContext: { awaitingResponse: true },
      source: {
        file: {
          name: 'notes.md',
          path: `${projectPath}/notes.md`,
          children: null,
        },
        code: 'older notes',
      },
    })
    h.controller.sendOrQueue('describe the changes', undefined, [])
    h.projectSignal.value = undefined
    h.readFile.mockResolvedValue(new TextEncoder().encode('saved notes'))
    h.actor.emit('ready-await')
    expect(h.controller.hasPendingWork.value).toBe(true)
    await waitFor(() =>
      expect(
        sentEvents(h.actor, ZookeeperManagerTransitions.MessageSend)[0]
      ).toMatchObject({
        fileSelectedDuringPrompting: {
          entry: expect.objectContaining({ path: `${projectPath}/notes.md` }),
          content: 'saved notes',
        },
      })
    )
  })

  function connectChat(
    controller: ZookeeperSessionController,
    dependencies: LegacyZookeeperSessionControllerDependencies,
    connectCommands?: () => ClientCommandTransport
  ) {
    let first = true
    const connections = createProjectConnections(new ProjectWriteLocks())
    onTestFinished(() => connections.dispose())
    const attach = (
      initialConversationId?: string | null,
      lifetime = new AbortController(),
      opening: object = dependencies.projectReference
    ) =>
      connections.connect(
        {
          ...dependencies,
          background: undefined,
          connectCommands,
          projectHost: {
            identity: () => opening,
            project: () => dependencies.projectReference,
            activeEditor: () => undefined,
            activeFile: () => undefined,
            activeSource: () => undefined,
          },
          savedRevision: () => undefined,
          refreshOpening: async () => {},
          initialConversationId,
        },
        (inputs) => {
          if (first) {
            first = false
            return controller
          }
          return createZookeeperSessionController(inputs)
        },
        lifetime.signal,
        () => () => {}
      )
    return attach
  }

  it('keeps the selected chat when the tab detaches while waiting for the previous connection', async () => {
    const { controller, dependencies } = createHarness({
      scoped: true,
      actorState: 'await',
      storeGet: Promise.resolve('latest'),
      savedHistory: ['chosen', 'latest'],
    })
    const draining = Promise.withResolvers<undefined>()
    const dispose = controller.dispose.bind(controller)
    const disposing = vi.spyOn(controller, 'dispose')
    disposing.mockImplementationOnce(async () => {
      await draining.promise
      await dispose()
    })
    const attach = connectChat(controller, dependencies)
    const first = new AbortController()
    await attach(undefined, first)
    await vi.waitFor(() =>
      expect(controller.currentConversationId.peek()).toBe('latest')
    )
    first.abort()
    await flushPromises()
    expect(disposing).toHaveBeenCalledOnce()
    const second = new AbortController()
    const connecting = attach('chosen', second)
    second.abort()
    draining.resolve(undefined)
    expect(await connecting).toBeUndefined()
    const returned = await attach()
    await vi.waitFor(() =>
      expect(returned?.conversationIds.peek()).toContain('chosen')
    )
    expect(returned?.currentConversationId.peek()).toBe('chosen')
  })

  it('can open a saved chat after selecting a draft during a slow history read', async () => {
    const history = Promise.withResolvers<string>()
    const { controller, dependencies, actor } = createHarness({
      scoped: true,
      actorState: 'await',
      storeGet: history.promise,
      savedHistory: ['older', 'latest'],
    })
    const attach = connectChat(controller, dependencies)
    await attach()
    expect(controller.awaitingHistorySelection).toBe(true)
    await attach(null)
    expect(controller.awaitingHistorySelection).toBe(false)
    history.resolve('latest')
    expect(
      dependencies.conversationStore.clearActiveConversation
    ).toHaveBeenCalledWith(projectId)
    await vi.waitFor(() =>
      expect(controller.conversationIds.peek()).toEqual(['older', 'latest'])
    )
    expect(controller.currentConversationId.peek()).toBeUndefined()
    await attach('older')
    await vi.waitFor(() =>
      expect(controller.currentConversationId.peek()).toBe('older')
    )
    expect(
      sentEvents(actor, ZookeeperManagerTransitions.CacheSetupAndConnect).map(
        (event) => event.conversationId
      )
    ).toEqual([undefined, 'older'])
  })

  it.each([false, true])(
    'keeps a fresh draft after socket setup until its first exchange (sent=%s)',
    async (sent) => {
      const { controller, dependencies, actor, conversationStore } =
        createHarness({
          scoped: true,
          actorState: 'await',
          initialConversationId: null,
          savedHistory: ['latest'],
          storeGet: Promise.resolve('latest'),
        })
      const attach = connectChat(controller, dependencies)
      const lifetime = new AbortController()
      await attach(null, lifetime)
      await vi.waitFor(() =>
        expect(controller.conversationIds.peek()).toEqual(['latest'])
      )
      actor.emit('ready', {
        conversationId: 'allocated',
        conversation: { exchanges: sent ? [completion] : [] },
      })
      await flushPromises()
      lifetime.abort()
      await flushPromises()
      const next = new TestActor()
      next.setSnapshot('await')
      managerMocks.create.mockReturnValue(next)
      if (sent)
        vi.mocked(conversationStore.readHistory).mockResolvedValueOnce({
          ids: ['latest', 'allocated'],
          resumeId: 'latest',
        })
      const returned = await attach()
      await vi.waitFor(() =>
        expect(returned?.conversationIds.peek()).toContain('latest')
      )
      expect(returned?.currentConversationId.peek()).toBe(
        sent ? 'allocated' : undefined
      )
    }
  )

  it.each(['same opening', 'new opening', 'another draft'])(
    'keeps the explicit saved chat after New Chat only for the same opening (%s)',
    async (returning) => {
      const { controller, dependencies } = createHarness({
        scoped: true,
        actorState: 'await',
        savedHistory: ['older', 'latest'],
      })
      const attach = connectChat(controller, dependencies)
      const lifetime = new AbortController()
      await attach(undefined, lifetime)
      await vi.waitFor(() =>
        expect(controller.conversationIds.peek()).toHaveLength(2)
      )
      await attach('older', lifetime)
      await vi.waitFor(() =>
        expect(controller.isClearingChat.peek()).toBe(false)
      )
      expect(controller.currentConversationId.peek()).toBe('older')
      if (returning === 'another draft') {
        await attach(null, lifetime)
        await vi.waitFor(() =>
          expect(controller.isClearingChat.peek()).toBe(false)
        )
      }
      lifetime.abort()
      await flushPromises()
      const actor = new TestActor()
      actor.setSnapshot('await')
      managerMocks.create.mockReturnValue(actor)
      const next = await attach(
        undefined,
        new AbortController(),
        returning === 'new opening' ? {} : dependencies.projectReference
      )
      await vi.waitFor(() =>
        expect(next?.conversationIds.peek()).toEqual(['older', 'latest'])
      )
      expect(next).not.toBe(controller)
      expect(next?.currentConversationId.peek()).toBe(
        returning === 'same opening' ? 'older' : undefined
      )
    }
  )

  it.each([
    { selected: undefined, expected: 'previous' },
    { selected: null, expected: undefined },
    { selected: 'older', expected: 'older' },
    { selected: 'deleted', expected: 'latest' },
  ])(
    'remembers a choice made before history loads across a quick detach ($selected)',
    async ({ selected, expected }) => {
      const ids = ['previous', 'older', 'latest']
      const { controller, dependencies, conversationStore } = createHarness({
        scoped: true,
        actorState: 'await',
        savedHistory: ids,
        initialConversationId: 'previous',
        storeGet: Promise.resolve('latest'),
      })
      const attach = connectChat(controller, dependencies)
      const first = new AbortController()
      await attach('previous', first)
      await vi.waitFor(() =>
        expect(controller.currentConversationId.peek()).toBe('previous')
      )
      first.abort()
      await flushPromises()
      const loading = Promise.withResolvers<{
        ids: string[]
        resumeId: string | undefined
      }>()
      vi.mocked(conversationStore.readHistory).mockReturnValueOnce(
        loading.promise
      )
      const brief = new AbortController()
      await attach(undefined, brief)
      if (selected !== undefined) await attach(selected, brief)
      brief.abort()
      await flushPromises()
      loading.resolve({ ids, resumeId: 'latest' })
      if (selected === null)
        vi.mocked(conversationStore.readHistory).mockResolvedValueOnce({
          ids,
          resumeId: undefined,
        })
      const returned = await attach()
      await vi.waitFor(() =>
        expect(returned?.conversationIds.peek()).toEqual(ids)
      )
      expect(returned?.currentConversationId.peek()).toBe(expected)
    }
  )

  it('keeps an active result transfer when reselecting the same chat', async () => {
    const { controller, dependencies } = createHarness({
      scoped: true,
      actorContext: { conversationId: 'current', awaitingResponse: true },
      storeGet: Promise.resolve('current'),
    })
    const savingResults = signal(true)
    const detach = vi.fn()
    const attach = connectChat(controller, dependencies, () => ({
      advertise: vi.fn(),
      handleRequest: vi.fn(),
      detach,
      savingResults,
      endTurn: () => {
        savingResults.value = false
      },
    }))
    const first = new AbortController()
    await attach('current', first)
    first.abort()
    expect(await attach('current')).toBe(controller)
    expect(detach).toHaveBeenCalledOnce()
    expect(savingResults.peek()).toBe(true)
  })

  it('preserves a prompt queued after a chat switch starts but before the connection reattaches', async () => {
    const { controller, dependencies, actor } = createHarness({
      scoped: true,
      actorContext: { conversationId: 'current', awaitingResponse: true },
      storeGet: Promise.resolve('current'),
      savedHistory: ['older', 'current'],
    })
    const attach = connectChat(controller, dependencies)
    await attach()
    const loading = Promise.withResolvers<undefined>()
    const opening = loading.promise.then(() => attach('older'))
    controller.sendOrQueue('keep this edit', undefined, [])
    expect(controller.queue.peek()).toHaveLength(1)
    loading.resolve(undefined)
    await opening
    expect(controller.queue.peek()).toMatchObject([{ text: 'keep this edit' }])
    expect(
      sentEvents(actor, ZookeeperManagerTransitions.ConversationClose)
    ).toHaveLength(0)
  })

  it.each([null, uuidNIL])(
    'waits for a project ID before connecting a saved chat (%s)',
    async (initialProjectId) => {
      const { controller, actor, conversationStore, zdsProject, project } =
        createHarness({
          actorState: 'await',
          scoped: true,
          initialProjectId,
          initialConversationId: 'older',
          savedHistory: ['older', 'newest'],
        })
      const connects = () =>
        sentEvents(actor, ZookeeperManagerTransitions.CacheSetupAndConnect)
      controller.reconnect()
      expect(connects()).toEqual([])
      expect(conversationStore.readHistory).not.toHaveBeenCalled()
      expect(controller.conversationLookupFailed.peek()).toBe(true)
      expect(controller.currentConversationId.peek()).toBe('older')

      zdsProject.projectIORefSignal.value = { ...project, projectId }
      controller.reconnect()
      expect(connects()).toEqual([])
      await flushPromises()
      expect(conversationStore.readHistory).toHaveBeenCalledWith(projectId)
      expect(connects()).toEqual([
        expect.objectContaining({ conversationId: 'older' }),
      ])
      expect(controller.conversationLookupFailed.peek()).toBe(false)
    }
  )

  it('lets New chat replace an unverified selection without a project ID', async () => {
    const { controller, actor } = createHarness({
      actorState: 'await',
      scoped: true,
      initialProjectId: null,
      initialConversationId: 'older',
    })
    await controller.startConversation()
    expect(controller.conversationLookupFailed.peek()).toBe(false)
    expect(controller.currentConversationId.peek()).toBeUndefined()
    expect(
      sentEvents(actor, ZookeeperManagerTransitions.CacheSetupAndConnect)
    ).toEqual([expect.objectContaining({ conversationId: undefined })])
  })

  it.each(['missing', 'identity mismatch', 'initial missing'])(
    'keeps an unverified saved chat disconnected until history confirms the selection (%s)',
    async (issue) => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const history = Promise.withResolvers<string>()
      const { controller, actor, conversationStore } = createHarness({
        actorState: 'await',
        scoped: true,
        storeGet: history.promise,
        initialConversationId:
          issue === 'initial missing' ? 'older' : undefined,
      })
      if (issue !== 'initial missing')
        await controller.openConversation('older')
      if (issue === 'identity mismatch')
        history.reject(
          new Error('Project identity changed or project.toml is invalid')
        )
      else history.resolve('newest')
      await flushPromises()
      expect(
        sentEvents(actor, ZookeeperManagerTransitions.CacheSetupAndConnect)
      ).toEqual([])
      expect(controller.conversationLookupFailed.peek()).toBe(true)
      expect(controller.currentConversationId.peek()).toBe('older')
      vi.mocked(conversationStore.readHistory).mockResolvedValueOnce({
        ids: ['older', 'newest'],
        resumeId: 'newest',
      })
      controller.reconnect()
      await flushPromises()
      expect(
        sentEvents(actor, ZookeeperManagerTransitions.CacheSetupAndConnect)
      ).toEqual([expect.objectContaining({ conversationId: 'older' })])
      expect(controller.conversationLookupFailed.peek()).toBe(false)
    }
  )

  it('explains a stale Recent Chats selection after history loads and keeps the open chat', async () => {
    const notice = vi.spyOn(toast, 'error').mockReturnValue('notice')
    const { controller, dependencies, actor } = createHarness({
      scoped: true,
      actorContext: { conversationId: 'current' },
      storeGet: Promise.resolve('current'),
      savedHistory: ['current'],
    })
    const attach = connectChat(controller, dependencies)
    await attach()
    await vi.waitFor(() =>
      expect(controller.conversationIds.peek()).toEqual(['current'])
    )
    await attach('missing')
    expect(notice).toHaveBeenCalledExactlyOnceWith(
      'This chat is unavailable in this project.',
      { id: 'zookeeper-unavailable-chat' }
    )
    expect(controller.currentConversationId.peek()).toBe('current')
    expect(
      sentEvents(actor, ZookeeperManagerTransitions.ConversationClose)
    ).toHaveLength(0)
  })

  it('connects only to the saved chat selected while project history loads', async () => {
    const history = Promise.withResolvers<string>()
    const ids = ['older', 'remembered', 'newest']
    const { controller, actor } = createHarness({
      actorState: 'await',
      scoped: true,
      storeGet: history.promise,
      savedHistory: ids,
      resumeConversationId: 'remembered',
    })
    await controller.openConversation('older')
    history.resolve('newest')
    await flushPromises()
    expect(
      sentEvents(actor, ZookeeperManagerTransitions.CacheSetupAndConnect)
    ).toEqual([expect.objectContaining({ conversationId: 'older' })])
    expect(controller.currentConversationId.peek()).toBe('older')
    expect(controller.conversationIds.peek()).toEqual(ids)
  })

  it('validates a reselected provisional chat instead of silently resuming the latest one', async () => {
    const history = Promise.withResolvers<string>()
    const { controller, dependencies, actor, conversationStore } =
      createHarness({
        scoped: true,
        actorState: 'await',
        storeGet: history.promise,
        resumeConversationId: 'retained',
      })
    const attach = connectChat(controller, dependencies)
    await attach()
    expect(controller.currentConversationId.peek()).toBe('retained')
    await attach('retained')
    history.resolve('latest')
    await flushPromises()
    const connects = () =>
      sentEvents(actor, ZookeeperManagerTransitions.CacheSetupAndConnect)
    expect(connects()).toHaveLength(0)
    expect(controller.conversationLookupFailed.peek()).toBe(true)
    expect(controller.currentConversationId.peek()).toBe('retained')
    vi.mocked(conversationStore.readHistory).mockResolvedValueOnce({
      ids: ['retained', 'latest'],
      resumeId: 'latest',
    })
    controller.reconnect()
    await flushPromises()
    expect(connects()).toEqual([
      expect.objectContaining({ conversationId: 'retained' }),
    ])
  })

  it.each(['allowed', 'failed', 'other missing chat'])(
    'keeps a missing selection when a late access check for the latest chat finishes (%s)',
    async (result) => {
      const access = Promise.withResolvers<boolean>()
      const check = vi.fn(() => access.promise)
      const { controller, dependencies, actor, conversationStore } =
        createHarness({
          scoped: true,
          actorState: 'await',
          storeGet: Promise.resolve('latest'),
          resumeConversationId: 'retained',
          canResumeConversation: check,
        })
      const attach = connectChat(controller, dependencies)
      await attach()
      await vi.waitFor(() => expect(check).toHaveBeenCalledOnce())
      expect(check.mock.calls[0]).toContain('latest')
      const selected = result === 'other missing chat' ? 'older' : 'retained'
      await attach(selected)
      if (result === 'failed') access.reject(new Error('Offline'))
      else access.resolve(true)
      await flushPromises()
      const connects = () =>
        sentEvents(actor, ZookeeperManagerTransitions.CacheSetupAndConnect)
      expect(connects()).toHaveLength(0)
      expect(controller.conversationLookupFailed.peek()).toBe(true)
      expect(controller.currentConversationId.peek()).toBe(selected)
      vi.mocked(conversationStore.readHistory).mockResolvedValueOnce({
        ids: [selected, 'latest'],
        resumeId: 'latest',
      })
      controller.reconnect()
      await flushPromises()
      expect(connects()).toEqual([
        expect.objectContaining({ conversationId: selected }),
      ])
      expect(check).toHaveBeenCalledOnce()
    }
  )

  it('uses the latest choice during a history retry without leaving a stale error', async () => {
    const { controller, dependencies, actor, conversationStore } =
      createHarness({
        scoped: true,
        actorState: 'await',
        initialConversationId: 'missing',
        storeGet: Promise.resolve('latest'),
      })
    const attach = connectChat(controller, dependencies)
    await attach('missing')
    await vi.waitFor(() =>
      expect(controller.conversationLookupFailed.peek()).toBe(true)
    )
    const retry = Promise.withResolvers<{ ids: string[]; resumeId: string }>()
    vi.mocked(conversationStore.readHistory).mockReturnValueOnce(retry.promise)
    controller.reconnect()
    await attach('new-choice')
    retry.resolve({ ids: ['latest', 'new-choice'], resumeId: 'latest' })
    await flushPromises()
    expect(controller.conversationLookupFailed.peek()).toBe(false)
    expect(
      sentEvents(actor, ZookeeperManagerTransitions.CacheSetupAndConnect)
    ).toEqual([expect.objectContaining({ conversationId: 'new-choice' })])
  })

  it('keeps follow-ups on the retained conversation while history loads on Back', async () => {
    const history = Promise.withResolvers<string>()
    const { controller, actor } = createHarness({
      scoped: true,
      actorState: 'await',
      savedHistory: ['retained', 'latest'],
      storeGet: history.promise,
      resumeConversationId: 'retained',
    })
    history.resolve('latest')
    expect(controller.currentConversationId.peek()).toBe('retained')
    expect(hasStartedConversation(controller)).toBe(true)
    expect(
      sentEvents(actor, ZookeeperManagerTransitions.CacheSetupAndConnect)
    ).toEqual([])
    await flushPromises()
    expect(controller.currentConversationId.peek()).toBe('retained')
  })

  it('locks a requested conversation while reading history and leaves a fresh draft editable', async () => {
    const history = Promise.withResolvers<string | undefined>()
    const requested = createHarness({
      actorState: 'await',
      scoped: true,
      initialConversationId: 'requested',
      savedHistory: ['requested', 'other'],
      storeGet: history.promise,
    })
    const fresh = createHarness({
      actorState: 'await',
      scoped: true,
      initialConversationId: null,
      storeGet: history.promise,
    })
    expect(hasStartedConversation(requested.controller)).toBe(true)
    expect(hasStartedConversation(fresh.controller)).toBe(false)
    history.resolve('other')
    await flushPromises()
    expect(hasStartedConversation(requested.controller)).toBe(true)
    expect(hasStartedConversation(fresh.controller)).toBe(false)
  })

  it('unlocks a new chat after removing its only queued first prompt', () => {
    const { actor, controller } = createHarness({
      scoped: true,
      initialConversationId: null,
    })
    actor.emit('other', {
      conversationId: 'assigned',
      conversation: { exchanges: [] },
    })
    controller.sendOrQueue('make a sphere', undefined, [])
    expect(hasStartedConversation(controller)).toBe(true)
    controller.removeQueued(controller.queue.value[0].id)
    expect(hasStartedConversation(controller)).toBe(false)
  })

  it('does not save a chat just because the server assigned an ID to a new draft', async () => {
    const { actor, controller, conversationStore } = createHarness({
      actorState: 'await',
      scoped: true,
      initialConversationId: null,
    })
    await flushPromises()
    actor.emit('ready-await', {
      conversationId: 'assigned',
      conversation: { exchanges: [] },
    })
    expect(hasStartedConversation(controller)).toBe(false)
    expect(conversationStore.saveProjectConversationId).not.toHaveBeenCalled()
    controller.sendOrQueue('Make a bracket', undefined, [])
    expect(hasStartedConversation(controller)).toBe(true)
    actor.emit('ready-await', {
      conversationId: 'assigned',
      conversation: interruptedConversation,
    })
    expect(conversationStore.saveProjectConversationId).toHaveBeenCalledWith({
      projectId,
      conversationId: 'assigned',
    })
  })

  it.each([
    { remembered: 'earlier', selected: undefined, expected: 'earlier' },
    { remembered: 'removed', selected: undefined, expected: 'latest' },
    { remembered: 'earlier', selected: null, expected: undefined },
    { remembered: 'earlier', selected: 'latest', expected: 'latest' },
  ])(
    'resumes a saved chat ($remembered) unless explicitly redirected ($selected)',
    async ({ remembered, selected, expected }) => {
      const { actor, conversationStore } = createHarness({
        actorState: 'await',
        scoped: true,
        initialConversationId: selected,
        resumeConversationId: remembered,
        storeGet: Promise.resolve('latest'),
        savedHistory: ['earlier', 'latest'],
      })
      await waitFor(() =>
        expect(
          sentEvents(actor, ZookeeperManagerTransitions.CacheSetupAndConnect)
        ).toEqual([expect.objectContaining({ conversationId: expected })])
      )
      expect(conversationStore.saveProjectConversationId).not.toHaveBeenCalled()
    }
  )

  it.each([
    { selected: null, expected: undefined },
    { selected: 'earlier', expected: 'earlier' },
    { selected: undefined, expected: 'latest' },
  ])(
    'opens the requested chat ($selected) without first connecting to another one',
    async ({ selected, expected }) => {
      const { actor, controller, conversationStore } = createHarness({
        actorState: 'await',
        scoped: true,
        initialConversationId: selected,
        savedHistory: ['earlier', 'latest'],
        storeGet: Promise.resolve('latest'),
      })
      await waitFor(() =>
        expect(
          sentEvents(actor, ZookeeperManagerTransitions.CacheSetupAndConnect)
        ).toEqual([expect.objectContaining({ conversationId: expected })])
      )
      expect(controller.conversationIds.value).toContain('latest')
      expect(conversationStore.saveProjectConversationId).not.toHaveBeenCalled()
    }
  )

  it('sends a saved chat follow-up from a project-only Design tab with an available entrypoint', async () => {
    await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
    const projects = createProjectSessionService({
      readFile: vi.fn(),
      writeFile: vi.fn(),
    })
    const tabs = createWorkspaceTabs()
    onTestFinished(() => tabs.dispose())
    const file = {
      name: 'main.kcl',
      path: fsZds.join(projectPath, 'main.kcl'),
      children: null,
    }
    const session = projects.openProject({
      contents: { name: 'bracket', path: projectPath, children: [file] },
      metadata: { title: 'Bracket', readWriteAccess: true },
    })
    tabs.visitProject(
      {
        scope: 'project',
        project: { kind: 'local', path: projectPath },
        projectOnly: true,
      },
      session,
      projects.retain,
      'project',
      'tab:bracket'
    )
    tabs.visitHome('/home')
    const { href, state } = chatDestination(
      tabs,
      { kind: 'local', path: projectPath },
      false
    )
    expect(state).toMatchObject({ workspaceTabId: 'tab:bracket' })
    const { target } = resolveNavigation(new URL(href, 'https://app.zoo.dev'))
    const active = projectRouteFile(target, session.project.peek())
    if (active instanceof Error) throw active
    expect(active?.path).toBe(file.path)
    const { actor, controller } = createHarness({
      actorState: 'ready-await',
      scoped: true,
      initialConversationId: 'older',
      savedHistory: ['older', 'latest'],
      source: active ? { file, code: 'size = 10' } : undefined,
    })
    await flushPromises()
    controller.sendOrQueue('check the size', undefined, [])
    await vi.waitFor(() =>
      expect(
        sentEvents(actor, ZookeeperManagerTransitions.MessageSend)
      ).toMatchObject([
        {
          prompt: 'check the size',
          fileSelectedDuringPrompting: { entry: { path: file.path } },
        },
      ])
    )
  })

  it('connects before a Modeling view exists and uses the current model for the next prompt', async () => {
    const harness = createHarness({ actorState: 'await', scoped: true })
    const { actor, controller, executingEditor, kclManager } = harness
    await waitFor(() =>
      expect(
        sentEvents(actor, ZookeeperManagerTransitions.CacheSetupAndConnect)
      ).toHaveLength(1)
    )

    const second: typeof kclManager = Object.assign(Object.create(kclManager), {
      path: `${projectPath}/parts.kcl`,
      code: 'part = 42',
    })
    actor.emit('ready-await', { cachedSetup: {} })
    controller.sendOrQueue('explain this part', undefined, [])
    expect(
      sentEvents(actor, ZookeeperManagerTransitions.MessageSend)
    ).toHaveLength(0)
    executingEditor.value = second
    await waitFor(() =>
      expect(
        sentEvents(actor, ZookeeperManagerTransitions.MessageSend)
      ).toEqual([
        expect.objectContaining({
          fileSelectedDuringPrompting: {
            entry: expect.objectContaining({ path: second.path }),
            content: 'part = 42',
          },
        }),
      ])
    )
    expect(
      sentEvents(actor, ZookeeperManagerTransitions.CacheSetupAndConnect)
    ).toHaveLength(1)
  })

  it.each(['queued', 'collecting'])(
    'keeps a %s prompt with its original project after switching projects',
    async (phase) => {
      let tab: string | undefined = 'part-tab'
      const commands = {
        advertise: vi.fn(),
        handleRequest: vi.fn(),
        currentTabId: () => tab,
        originTabId: () => 'main-tab',
      }
      const source = {
        file: {
          name: 'part.kcl',
          path: projectPath + '/part.kcl',
          children: null,
        },
        code: 'size = 10',
      }
      const collected = Promise.withResolvers<[]>()
      projectFilesMocks.collect.mockReturnValueOnce(collected.promise)
      const { actor, controller, projectSignal } = createHarness({
        actorState: phase === 'queued' ? 'ready' : 'ready-await',
        actorContext: {
          conversationId: 'bracket',
          conversation: { exchanges: [] },
        },
        clientCommands: commands,
        scoped: true,
        source,
      })
      controller.sendOrQueue('make it larger', undefined, [])
      if (phase === 'collecting')
        await vi.waitFor(() =>
          expect(projectFilesMocks.collect).toHaveBeenCalled()
        )
      tab = undefined
      projectSignal.value = undefined
      expect(controller.originTabId).toBe('part-tab')
      if (phase === 'queued')
        actor.emit('ready-await', actor.getSnapshot().context)
      collected.resolve([])
      await waitFor(() =>
        expect(
          sentEvents(actor, ZookeeperManagerTransitions.MessageSend)
        ).toEqual([
          expect.objectContaining({
            prompt: 'make it larger',
            originTabId: 'part-tab',
            fileSelectedDuringPrompting: {
              entry: source.file,
              content: source.code,
            },
          }),
        ])
      )
    }
  )

  it.each([
    { name: 'part.png', isBinary: true, bytes: [0x89, 0x50, 0x4e, 0x47, 0xff] },
    { name: 'notes.md', isBinary: false, bytes: [65, 66] },
  ])(
    'preserves binary bytes and empty text edits for an active $name',
    async ({ name, isBinary, bytes }) => {
      await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
      const fs = createMemoryFileSystem(fsZds)
      const file = { name, path: fs.join(projectPath, name), children: null }
      await fs.mkdir(projectPath, { recursive: true })
      await fs.writeFile(file.path, new Uint8Array(bytes))
      const scheduler = createFileOperationsScheduler(fs)
      onTestFinished(() => scheduler.dispose())
      const { collectProjectFiles } = await vi.importActual<
        typeof ProjectFilesModule
      >('@src/lib/projectSession/projectFiles')
      projectFilesMocks.collect.mockImplementationOnce((args) =>
        collectProjectFiles({ ...args, fileOperations: scheduler.operations })
      )
      const { actor, controller } = createHarness({
        actorState: 'ready-await',
        scoped: true,
        source: { file, code: '', isBinary },
      })

      expect(controller.activeFilePath?.()).toBe(file.path)
      controller.sendOrQueue('Inspect the active file', undefined, [])
      const sent = () =>
        sentEvents(actor, ZookeeperManagerTransitions.MessageSend)
      await waitFor(() => expect(sent()).toHaveLength(1))
      const [message] = sent()
      expect(message.fileSelectedDuringPrompting.entry).toEqual(file)
      expect(await encodeLegacyProjectFiles(message.projectFiles)).toEqual({
        [name]: isBinary ? bytes : [],
      })
    }
  )

  it('sends a prompt from an active Markdown file with no Modeling view', async () => {
    const source = {
      file: {
        name: 'notes.md',
        path: `${projectPath}/notes.md`,
        children: null,
      },
      code: '# Design notes',
    }
    const { actor, controller } = createHarness({
      actorState: 'ready-await',
      scoped: true,
      cloudProjectId: 'remote-one',
      actorContext: { cloudProjectSave: true },
      source,
    })
    controller.sendOrQueue('summarize these notes', undefined, [])
    await waitFor(() =>
      expect(
        sentEvents(actor, ZookeeperManagerTransitions.MessageSend)
      ).toEqual([
        expect.objectContaining({
          prompt: 'summarize these notes',
          fileSelectedDuringPrompting: {
            entry: source.file,
            content: source.code,
          },
          selections: null,
          engineApiCallId: undefined,
        }),
      ])
    )
    expect(
      sentEvents(actor, ZookeeperManagerTransitions.MessageSend)[0]
        .savedCloudRevision
    ).toBeUndefined()
    await waitFor(() => expect(controller.queue.peek()).toEqual([]))
  })

  it('sends the selected queued prompt when Steer is clicked while idle', async () => {
    const { actor, controller } = createHarness({ actorState: 'ready' })
    controller.sendOrQueue('first prompt', undefined, [])
    controller.sendOrQueue('second prompt', undefined, [])
    actor.setSnapshot('ready-await')
    const queued = controller.queue.peek()[1]
    controller.steer(queued.id)
    await waitFor(() =>
      expect(
        sentEvents(actor, ZookeeperManagerTransitions.MessageSend)[0]
      ).toEqual(expect.objectContaining({ prompt: 'second prompt' }))
    )
    expect(sentEvents(actor, ZookeeperManagerTransitions.Interrupt)).toEqual([])
  })

  it('restores the selected original files, applying nothing when retrieval fails or the project changes', async () => {
    vi.spyOn(fsZds, 'join').mockImplementation((...parts) =>
      posix.join(...parts)
    )
    const h = createHarness({
      actorState: 'ready-await',
      actorContext: {
        conversationId: 'chat',
        conversation: {
          exchanges: [
            {
              migrationRequestId: 'original',
              deltasAggregated: '',
              responses: [{ end_of_stream: { whole_response: 'Migrated.' } }],
            },
          ],
        },
        migrationOriginals: [
          {
            requestId: 'original',
            projectId: `local:${projectId}`,
            savedAt: 1,
          },
        ],
      },
    })
    const fetchOriginal = vi.spyOn(globalThis, 'fetch')
    const restored = {
      type: ZookeeperManagerTransitions.MigrationRestored,
      requestId: 'original',
    }
    fetchOriginal.mockResolvedValueOnce(new Response(null, { status: 404 }))
    await h.controller.restoreMigration('original')
    expect(h.applyEdits).not.toHaveBeenCalled()
    expect(h.actor.send).not.toHaveBeenCalledWith(restored)
    const snapshot = () =>
      Response.json({ 'main.kcl': [65], 'parts/part.bin': [0, 255] })
    fetchOriginal.mockResolvedValueOnce(snapshot())
    await h.controller.restoreMigration('original')
    expect(fetchOriginal).toHaveBeenCalledWith(
      expect.stringContaining('/ml/kcl/migrations/original/original'),
      expect.objectContaining({
        headers: { Authorization: 'Bearer initial-token' },
      })
    )
    expect(h.applyEdits).toHaveBeenCalledWith(projectPath, [
      {
        path: `${projectPath}/main.kcl`,
        contents: Uint8Array.of(65),
      },
      {
        path: `${projectPath}/parts/part.bin`,
        contents: Uint8Array.of(0, 255),
      },
    ])
    expect(h.reloadFiles).toHaveBeenCalledOnce()
    expect(h.actor.send).toHaveBeenCalledWith(restored)
    const pending = Promise.withResolvers<Response>()
    fetchOriginal.mockReturnValueOnce(pending.promise)
    const restore = h.controller.restoreMigration('original')
    h.projectSignal.value = undefined
    pending.resolve(snapshot())
    await restore
    expect(h.applyEdits).toHaveBeenCalledTimes(1)
  })

  it.each(['saved', 'dirty', 'different buffer', 'revision changed'] as const)(
    'uses the saved revision only for matching editor contents (%s)',
    async (state) => {
      const h = createHarness({
        cloudProjectId: 'remote-one',
        actorState: 'ready-await',
        actorContext: { cloudProjectSave: true },
      })
      h.savedRevision.mockReturnValue('1')
      if (state === 'dirty') h.dirty.mockReturnValue(true)
      if (state === 'different buffer')
        h.readFile.mockResolvedValue(new Uint8Array())
      if (state === 'revision changed') h.savedRevision.mockReturnValueOnce('0')
      h.controller.sendOrQueue('edit this bracket', undefined, [])
      await waitFor(() =>
        expect(
          sentEvents(h.actor, ZookeeperManagerTransitions.MessageSend)
        ).toHaveLength(1)
      )
      expect(
        sentEvents(h.actor, ZookeeperManagerTransitions.MessageSend)[0]
          .savedCloudRevision
      ).toBe(state === 'saved' ? '1' : undefined)
      expect(
        projectFilesMocks.collect.mock.lastCall?.[0].kclOnly ?? false
      ).toBe(state === 'saved')
    }
  )

  it.each([
    { scoped: false, cloud: true },
    { scoped: true, cloud: true },
    { scoped: true, cloud: false },
  ])(
    'saves the chat ID before collecting files (scoped: $scoped, cloud: $cloud)',
    async ({ scoped, cloud }) => {
      const h = createHarness({
        scoped,
        cloudProjectId: cloud ? 'remote-one' : undefined,
        actorState: 'await',
      })
      const saved = Promise.withResolvers<undefined>()
      let remoteRevision = 'before-chat-save'
      h.savedRevision.mockImplementation(() => remoteRevision)
      const save = vi.mocked(h.conversationStore.saveProjectConversationId)
      save.mockImplementation(async () => {
        await saved.promise
        remoteRevision = 'after-chat-save'
      })
      const sent = () =>
        sentEvents(h.actor, ZookeeperManagerTransitions.MessageSend)
      h.executingEditor.value = h.kclManager
      h.actor.emit('ready-await', {
        cloudProjectSave: cloud,
        conversationId: 'new-chat',
        conversation: { exchanges: [] },
      })
      h.controller.sendOrQueue('edit this bracket', undefined, [])
      try {
        await waitFor(() =>
          expect(save).toHaveBeenCalledWith({
            projectId,
            conversationId: 'new-chat',
          })
        )
        expect(projectFilesMocks.collect).not.toHaveBeenCalled()
        expect(sent()).toEqual([])
      } finally {
        saved.resolve(undefined)
      }
      await waitFor(() =>
        expect(sent()).toMatchObject([
          { savedCloudRevision: cloud ? remoteRevision : undefined },
        ])
      )
    }
  )

  it('keeps a failed prompt visible while a follow-up waits in the queue', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(toast, 'error').mockReturnValue('error')
    const { controller, actor, executingEditor, kclManager } = createHarness({
      scoped: true,
      actorState: 'await',
      clientCommands: {
        advertise: vi.fn(),
        handleRequest: vi.fn(),
        currentTabId: () => 'bracket-tab',
      },
    })
    executingEditor.value = kclManager
    actor.emit('ready-await', {
      conversationId: 'new-chat',
      conversation: { exchanges: [] },
    })
    projectFilesMocks.collect.mockRejectedValueOnce(
      new Error('File unavailable')
    )
    controller.sendOrQueue('Make a bracket', undefined, [])
    await vi.waitUntil(() => controller.queue.peek()[0]?.preparationFailed)
    controller.sendOrQueue('Add a fillet', undefined, [])
    expect(controller.conversationDetails.peek().get('new-chat')).toMatchObject(
      {
        summary: 'Make a bracket',
        status: 'error',
      }
    )
    expect(controller.queuedPromptCounts.peek().get('new-chat')).toBe(1)
    const sent = () =>
      sentEvents(actor, ZookeeperManagerTransitions.MessageSend)
    expect(sent()).toEqual([])
    controller.removeQueued(controller.queue.peek()[0].id)
    await vi.waitFor(() =>
      expect(sent()).toMatchObject([{ prompt: 'Add a fillet' }])
    )
  })

  it('reports a failed cloud chat save and retries the queued prompt', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const showError = vi.spyOn(toast, 'error').mockReturnValue('error')
    const h = createHarness({
      scoped: true,
      cloudProjectId: 'remote-one',
      actorState: 'await',
    })
    const save = Promise.withResolvers<undefined>()
    vi.mocked(h.conversationStore.saveProjectConversationId)
      .mockReturnValueOnce(save.promise)
      .mockResolvedValue(undefined)
    h.executingEditor.value = h.kclManager
    h.savedRevision.mockReturnValue('saved-revision')
    h.actor.emit('ready-await', {
      cloudProjectSave: true,
      conversationId: 'new-chat',
      conversation: { exchanges: [] },
    })
    h.controller.sendOrQueue('edit this bracket', undefined, [])
    await waitFor(() =>
      expect(
        h.conversationStore.saveProjectConversationId
      ).toHaveBeenCalledOnce()
    )
    save.reject(new Error('Could not save the project.'))
    await waitFor(() =>
      expect(showError).toHaveBeenCalledWith(
        expect.stringContaining('Could not save the project.'),
        expect.anything()
      )
    )
    expect(
      sentEvents(h.actor, ZookeeperManagerTransitions.MessageSend)
    ).toEqual([])
    const queued = h.controller.queue.peek()[0]
    expect(queued.text).toBe('edit this bracket')
    h.controller.steer(queued.id)
    await waitFor(() =>
      expect(
        sentEvents(h.actor, ZookeeperManagerTransitions.MessageSend)
      ).toEqual([
        expect.objectContaining({ savedCloudRevision: 'saved-revision' }),
      ])
    )
    expect(h.conversationStore.saveProjectConversationId).toHaveBeenCalledTimes(
      2
    )
  })

  it('owns billing transitions and auth rotation without a mounted pane', () => {
    const { actor, billingSend, controller, conversationStore } =
      createHarness()

    actor.emit('other', {
      awaitingResponse: true,
      conversationId: 'conversation-id',
    })
    controller.updateAuthToken('rotated-token')
    actor.emit('other', { awaitingResponse: false })

    expect(managerMocks.create).toHaveBeenCalledOnce()
    expect(managerMocks.create.mock.calls[0]?.[0]).toBe('initial-token')
    expect(
      sentEvents(actor, ZookeeperManagerTransitions.AuthTokenChanged)
    ).toEqual([
      {
        type: ZookeeperManagerTransitions.AuthTokenChanged,
        apiToken: 'rotated-token',
      },
    ])
    expect(controller.actor).toBe(actor)
    expect(conversationStore.saveProjectConversationId).toHaveBeenCalledWith({
      projectId,
      conversationId: 'conversation-id',
    })
    expect(billingSend.mock.calls.map(([event]) => event)).toEqual([
      { type: BillingTransition.UsageStarted },
      { type: BillingTransition.UsageEnded },
      { type: BillingTransition.Update, apiToken: 'rotated-token' },
    ])
  })

  it.each([
    {
      errorMessage: 'Failed to update Zookeeper history.',
      getWorker: () => workerMocks.histories[0],
    },
    {
      errorMessage: 'Failed to process Zookeeper file updates.',
      getWorker: () => workerMocks.processors[0],
    },
  ])(
    'continues snapshot reconciliation when a worker fails',
    async ({ errorMessage, getWorker }) => {
      const consoleError = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {})
      const { actor, billingSend, controller } = createHarness()

      actor.emit('other', { awaitingResponse: true })
      controller.sendOrQueue('send after worker failure', undefined, [])
      getWorker()?.handleActorSnapshot.mockImplementationOnce(() => {
        throw new Error('worker failed')
      })

      actor.emit('ready-await', { awaitingResponse: false })

      expect(consoleError).toHaveBeenCalledWith(errorMessage, expect.any(Error))
      expect(billingSend).toHaveBeenCalledWith({
        type: BillingTransition.UsageEnded,
      })
      expect(zookeeperPromptRunningSignal.value).toBe(false)
      await vi.waitFor(() => {
        expect(
          sentEvents(actor, ZookeeperManagerTransitions.MessageSend)
        ).toHaveLength(1)
      })
    }
  )

  it('submits a queued prompt when the persistent actor becomes ready', async () => {
    const { actor, controller, kclManager, project } = createHarness({
      actorContext: { awaitingResponse: true },
    })
    const attachment = new File(['notes'], 'notes.txt')

    controller.sendOrQueue('add two holes', undefined, [attachment])
    expect(controller.queue.value).toHaveLength(1)

    actor.emit('ready-await', { awaitingResponse: false })

    await vi.waitFor(() => {
      expect(
        sentEvents(actor, ZookeeperManagerTransitions.MessageSend)
      ).toHaveLength(1)
    })
    expect(controller.queue.value).toHaveLength(0)
    expect(projectFilesMocks.collect).toHaveBeenCalledWith({
      exclude: isSavedResult,
      fileNames: kclManager.fileNames,
      fileOperations: expect.objectContaining({
        readFile: expect.any(Function),
      }),
      projectContext: project,
      selectedFileContents: kclManager.code,
      selectedFilePath: kclManager.path,
    })
    expect(
      sentEvents(actor, ZookeeperManagerTransitions.MessageSend)[0]
    ).toMatchObject({
      additionalFiles: [attachment],
      prompt: 'add two holes',
      projectFiles: [],
      type: ZookeeperManagerTransitions.MessageSend,
    })
  })

  it.each([undefined, 'remote-one'])(
    'queues a full migration snapshot after ordinary prompts (%s)',
    async (cloudProjectId) => {
      const { actor, controller, savedRevision } = createHarness({
        actorState: 'ready-await',
        cloudProjectId,
        actorContext: { awaitingResponse: true, cloudProjectSave: true },
      })
      savedRevision.mockReturnValue('saved-rev')
      controller.sendOrQueue('finish the bracket', undefined, [])
      controller.migrateKcl()
      const submission = controller.queue.value[1]
      expect(controller.queue.value).toHaveLength(2)
      expect(projectFilesMocks.collect).not.toHaveBeenCalled()

      actor.emit('ready-await', { awaitingResponse: false })

      await vi.waitFor(() => {
        expect(
          sentEvents(actor, ZookeeperManagerTransitions.MessageSend)
        ).toHaveLength(2)
      })
      expect(
        sentEvents(actor, ZookeeperManagerTransitions.MessageSend).map(
          ({ prompt }) => prompt
        )
      ).toEqual(['finish the bracket', 'Migrate this project to KCL 3.0.'])
      expect(projectFilesMocks.collect).toHaveBeenLastCalledWith(
        expect.objectContaining({
          skipUnreadableFiles: false,
        })
      )
      expect(
        projectFilesMocks.collect.mock.lastCall?.[0].kclOnly
      ).toBeUndefined()
      expect(
        sentEvents(actor, ZookeeperManagerTransitions.MessageSend)[1]
      ).toMatchObject({
        prompt: 'Migrate this project to KCL 3.0.',
        additionalFiles: [],
        savedCloudRevision: undefined,
        migration: {
          request_id: submission.id,
          project_snapshot: {
            project_id: cloudProjectId
              ? `cloud:${cloudProjectId}`
              : `local:${projectId}`,
            snapshot_id: submission.id,
          },
        },
      })
    }
  )

  it.for([
    'current',
    'other project',
    'other file',
    'superseded',
    'ordinary prompt',
  ])(
    'matches a migration after reconnect without a replay correlation ID (%s)',
    async (replay, { onTestFinished }) => {
      await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
      vi.stubGlobal('WebSocket', ControllableSetupWebSocket)
      const actor = createActor(zookeeperManagerMachine, {
        input: { apiToken: 'test', projectPath },
      }).start()
      const conversationId = 'migrating'
      onTestFinished(() => {
        actor.stop()
        vi.unstubAllGlobals()
        ControllableSetupWebSocket.instances.length = 0
        localStorage.removeItem(
          `zookeeper.migrationOriginals.${conversationId}`
        )
      })
      managerMocks.create.mockReturnValueOnce(actor)
      const { controller } = createHarness({
        scoped: true,
        source: {
          file: {
            path: projectPath + '/main.kcl',
            name: 'main.kcl',
            children: null,
          },
          code: 'width = 2',
        },
      })
      const connect = async () => {
        const ws = await vi.waitUntil(() =>
          ControllableSetupWebSocket.instances.shift()
        )
        ws.open()
        await vi.waitUntil(() =>
          ws.sentPayloads.includes(JSON.stringify({ type: 'list_modes' }))
        )
        return ws
      }
      const first = await connect()
      const ready = { conversation_id: { conversation_id: conversationId } }
      first.receive(ready)
      await vi.waitUntil(() =>
        actor.getSnapshot().matches(ZookeeperManagerStates.Ready)
      )
      controller.migrateKcl()
      const id = controller.queue.peek()[0].id
      await vi.waitUntil(() => actor.getSnapshot().context.awaitingResponse)
      const wire: unknown = first.sentPayloads.at(-1)
      assert.instanceOf(wire, Uint8Array)
      expect(decode(wire)).toMatchObject({
        type: 'migrate_kcl',
        request: {
          request_id: id,
          project_snapshot: {
            project_id: 'local:' + projectId,
            snapshot_id: id,
          },
          entrypoint: 'main.kcl',
        },
      })
      first.closeWithCode(1006)
      if (replay === 'superseded')
        recordMigrationRestoreCandidate(projectPath, 'newer')
      controller.reconnect()
      const next = await connect()
      next.receive({
        replay: {
          messages: [
            encodeReplayMessage({
              type: 'user',
              content: KCL_MIGRATION_PROMPT,
              project_name:
                replay === 'other project'
                  ? 'local:other'
                  : 'local:' + projectId,
              active_file: replay === 'other file' ? 'second.kcl' : 'main.kcl',
              ...(replay === 'ordinary prompt'
                ? { correlation_id: 'unrelated' }
                : {}),
            }),
          ],
        },
      })
      next.receive(ready)
      await vi.waitUntil(() => !controller.isResumingInterruptedTurn.peek())
      expect(
        next.sentPayloads.includes(
          JSON.stringify({ type: 'system', command: 'continue' })
        )
      ).toBe(replay === 'current')
      expect(projectFilesMocks.collect).toHaveBeenCalledTimes(
        replay === 'current' ? 2 : 1
      )
      if (replay === 'other project') {
        const warning = vi.spyOn(toast, 'error').mockReturnValue('notice')
        const before = [...next.sentPayloads]
        const transcript = actor.getSnapshot().context.conversation
        controller.resumeInterruptedTurn()
        await vi.waitFor(() =>
          expect(warning).toHaveBeenCalledWith(
            expect.stringContaining('another project')
          )
        )
        expect(next.sentPayloads).toEqual(before)
        expect(actor.getSnapshot().context.conversation).toBe(transcript)
        expect(
          actor
            .getSnapshot()
            .matches(ZookeeperManagerStates.WaitForContinueCheck)
        ).toBe(true)
        expect(controller.isResumingInterruptedTurn.peek()).toBe(false)
        expect(controller.hasPendingWork.peek()).toBe(false)
      }
    }
  )

  it('updates one bottom-center progress notification without a mounted pane', () => {
    const loading = vi
      .spyOn(toast, 'loading')
      .mockReturnValue('file-write-toast')
    const dismiss = vi.spyOn(toast, 'dismiss')
    createHarness()
    const processor = workerMocks.processors.at(-1)!

    processor.fileWriteProgress.value = { written: 0, total: 25 }
    expect(loading).toHaveBeenLastCalledWith('0 of 25 files written', {
      id: expect.any(String),
      position: 'bottom-center',
    })
    const toastId = loading.mock.calls[0][1]?.id
    processor.fileWriteProgress.value = { written: 12, total: 25 }
    expect(loading).toHaveBeenLastCalledWith('12 of 25 files written', {
      id: toastId,
      position: 'bottom-center',
    })
    processor.fileWriteProgress.value = undefined
    expect(dismiss).toHaveBeenLastCalledWith(toastId)
  })

  it('dismisses progress on session disposal and ignores subsequent updates', async () => {
    const loading = vi
      .spyOn(toast, 'loading')
      .mockReturnValue('file-write-toast')
    const dismiss = vi.spyOn(toast, 'dismiss')
    const { controller } = createHarness()
    const processor = workerMocks.processors.at(-1)!
    processor.fileWriteProgress.value = { written: 1, total: 25 }
    const toastId = loading.mock.calls[0][1]?.id

    await controller.dispose()
    expect(dismiss).toHaveBeenLastCalledWith(toastId)
    loading.mockClear()
    processor.fileWriteProgress.value = { written: 2, total: 25 }
    expect(loading).not.toHaveBeenCalled()
  })

  it('waits for file edits and editor synchronization before collecting the next prompt', async () => {
    const { actor, controller } = createHarness({ actorState: 'ready-await' })
    const processor = workerMocks.processors.at(-1)!
    processor.hasPendingRequests = true
    controller.sendOrQueue('use the new files', undefined, [])
    actor.emit('ready-await', { awaitingResponse: false })
    await flushPromises()
    expect(projectFilesMocks.collect).not.toHaveBeenCalled()
    expect(
      sentEvents(actor, ZookeeperManagerTransitions.MessageSend)
    ).toHaveLength(0)
    expect(controller.queue.value).toHaveLength(1)

    processor.hasPendingRequests = false
    processor.onQueueIdle()
    await vi.waitFor(() => {
      expect(
        sentEvents(actor, ZookeeperManagerTransitions.MessageSend)
      ).toHaveLength(1)
    })
    expect(controller.queue.value).toHaveLength(0)
  })

  it('retains a prompt through a same-project editor readiness gap', async () => {
    const { actor, controller, executingEditor, kclManager } = createHarness({
      actorState: 'ready-await',
    })

    executingEditor.value = undefined
    controller.sendOrQueue('add a mounting hole', undefined, [])

    expect(controller.queue.value).toHaveLength(1)
    expect(projectFilesMocks.collect).not.toHaveBeenCalled()

    executingEditor.value = kclManager

    await vi.waitFor(() => {
      expect(
        sentEvents(actor, ZookeeperManagerTransitions.MessageSend)
      ).toHaveLength(1)
    })
    expect(controller.queue.value).toHaveLength(0)
  })

  it('does not submit a queued prompt removed during project collection', async () => {
    const collectedFiles = Promise.withResolvers<[]>()
    projectFilesMocks.collect.mockReturnValueOnce(collectedFiles.promise)
    const { actor, controller } = createHarness({
      actorContext: { awaitingResponse: true },
    })

    controller.sendOrQueue('remove this prompt', undefined, [])
    const queuedMessage = controller.queue.value[0]
    if (!queuedMessage) {
      throw new Error('Expected the prompt to be queued')
    }
    actor.emit('ready-await', { awaitingResponse: false })
    expect(projectFilesMocks.collect).toHaveBeenCalledOnce()

    controller.removeQueued(queuedMessage.id)
    collectedFiles.resolve([])
    await flushPromises()

    expect(controller.queue.value).toHaveLength(0)
    expect(
      sentEvents(actor, ZookeeperManagerTransitions.MessageSend)
    ).toHaveLength(0)
  })

  it('waits for the exact prompt-ready actor state', async () => {
    const { actor, controller } = createHarness({ actorState: 'ready' })

    controller.sendOrQueue('wait for request await', undefined, [])

    expect(controller.queue.value).toHaveLength(1)
    expect(projectFilesMocks.collect).not.toHaveBeenCalled()

    actor.emit('ready-await')

    await vi.waitFor(() => {
      expect(
        sentEvents(actor, ZookeeperManagerTransitions.MessageSend)
      ).toHaveLength(1)
    })
    expect(controller.queue.value).toHaveLength(0)
  })

  it('keeps rapid prompts in submission order', async () => {
    const firstCollection = Promise.withResolvers<[]>()
    const secondCollection = Promise.withResolvers<[]>()
    projectFilesMocks.collect
      .mockReturnValueOnce(firstCollection.promise)
      .mockReturnValueOnce(secondCollection.promise)
    const { actor, controller } = createHarness({
      actorState: 'ready-await',
    })

    controller.sendOrQueue('first prompt', undefined, [])
    controller.sendOrQueue('second prompt', undefined, [])

    expect(projectFilesMocks.collect).toHaveBeenCalledOnce()
    expect(controller.queue.value.map(({ text }) => text)).toEqual([
      'first prompt',
      'second prompt',
    ])

    firstCollection.resolve([])
    await vi.waitFor(() => {
      expect(projectFilesMocks.collect).toHaveBeenCalledTimes(2)
    })
    secondCollection.resolve([])
    await vi.waitFor(() => {
      expect(
        sentEvents(actor, ZookeeperManagerTransitions.MessageSend)
      ).toHaveLength(2)
    })

    expect(
      sentEvents(actor, ZookeeperManagerTransitions.MessageSend).map(
        ({ prompt }) => prompt
      )
    ).toEqual(['first prompt', 'second prompt'])
  })

  it('recollects project files when editor code changes during collection', async () => {
    const firstCollection = Promise.withResolvers<[]>()
    projectFilesMocks.collect.mockReturnValueOnce(firstCollection.promise)
    const { actor, controller, kclManager } = createHarness({
      actorState: 'ready-await',
    })

    controller.sendOrQueue('use the current code', undefined, [])
    kclManager.code = 'updated code'
    firstCollection.resolve([])

    await vi.waitFor(() => {
      expect(projectFilesMocks.collect).toHaveBeenCalledTimes(2)
      expect(
        sentEvents(actor, ZookeeperManagerTransitions.MessageSend)
      ).toHaveLength(1)
    })
    expect(
      sentEvents(actor, ZookeeperManagerTransitions.MessageSend)[0]
        ?.fileSelectedDuringPrompting.content
    ).toBe('updated code')
  })

  it.each([true, false])(
    'opens the same extracted ZIP with a saved chat (owner: %s)',
    async (owner) => {
      const id = '22222222-2222-4222-8222-222222222222'
      const toml = `[settings.meta]
id = "${projectId}"
[zookeeper."dev.zoo.dev"]
conversation_ids = ["${id}"]
`
      const files = {
        readFile: vi.fn(async () => new TextEncoder().encode(toml)),
        writeFile: vi.fn(),
      }
      const projectStore = makeProjectZookeeperConversationStore(
        files as unknown as FileOperationsRegistryService,
        projectPath,
        'dev.zoo.dev'
      )
      const catalog = createConversationCatalog()
      vi.stubGlobal(
        'fetch',
        vi.fn(async () =>
          Response.json({
            items: [
              {
                id: owner ? id : 'someone-elses-chat',
                first_prompt: 'Bracket',
                updated_at: '2026-12-01T00:00:00Z',
              },
            ],
            next_page: null,
          })
        )
      )
      onTestFinished(() => {
        vi.unstubAllGlobals()
      })
      const { actor, controller } = createHarness({
        scoped: true,
        actorState: 'await',
        projectStore,
        canResumeConversation: catalog.canResume,
      })
      await waitFor(() =>
        expect(
          sentEvents(actor, ZookeeperManagerTransitions.CacheSetupAndConnect)
        ).toEqual([
          expect.objectContaining({ conversationId: owner ? id : undefined }),
        ])
      )
      controller.reconnect()
      expect(
        sentEvents(actor, ZookeeperManagerTransitions.CacheSetupAndConnect).at(
          -1
        )
      ).toMatchObject({ conversationId: owner ? id : undefined })
      expect(files.writeFile).not.toHaveBeenCalled()
    }
  )

  it.each([true, false])(
    'keeps the saved conversation until a retry confirms access (owned: %s)',
    async (owned) => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const retry = Promise.withResolvers<boolean>()
      const check = vi
        .fn()
        .mockRejectedValueOnce(new Error('Catalog unavailable'))
        .mockReturnValueOnce(retry.promise)
      const { actor, controller, conversationStore } = createHarness({
        actorState: 'await',
        scoped: true,
        resumeConversationId: 'saved',
        storeGet: Promise.resolve('latest'),
        savedHistory: ['saved', 'latest'],
        canResumeConversation: check,
      })
      const connects = () =>
        sentEvents(actor, ZookeeperManagerTransitions.CacheSetupAndConnect)
      await waitFor(() =>
        expect(controller.conversationLookupFailed.value).toBe(true)
      )
      expect(controller.currentConversationId.value).toBe('saved')
      expect(controller.conversationIds.value).toEqual(['saved', 'latest'])
      expect(connects()).toHaveLength(0)
      controller.reconnect()
      controller.reconnect()
      expect(check).toHaveBeenCalledTimes(2)
      expect(check.mock.calls.map(([id]) => id)).toEqual(['saved', 'saved'])
      expect(connects()).toHaveLength(0)
      retry.resolve(owned)
      await waitFor(() =>
        expect(connects()).toEqual([
          expect.objectContaining({
            conversationId: owned ? 'saved' : undefined,
          }),
        ])
      )
      expect(controller.conversationLookupFailed.value).toBe(false)
      expect(conversationStore.saveProjectConversationId).not.toHaveBeenCalled()
    }
  )

  it.each([
    ['pending', 'older'],
    ['failed', 'older'],
    ['pending', 'retained'],
    ['failed', 'retained'],
  ])(
    'lets an explicit chat replace a %s automatic access check (%s)',
    async (stage, selected) => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const access = Promise.withResolvers<boolean>()
      const check = vi.fn(() => access.promise)
      const { actor, controller, dependencies } = createHarness({
        actorState: 'await',
        scoped: true,
        savedHistory: ['retained', 'older'],
        resumeConversationId: 'retained',
        canResumeConversation: check,
      })
      const attach = connectChat(controller, dependencies)
      await attach()
      await vi.waitFor(() => expect(check).toHaveBeenCalledOnce())
      expect(check.mock.calls[0]).toContain('retained')
      if (stage === 'failed') {
        access.reject(new Error('Offline'))
        await vi.waitFor(() =>
          expect(controller.conversationLookupFailed.peek()).toBe(true)
        )
      }
      await attach(selected)
      if (stage === 'pending') access.reject(new Error('Late failure'))
      await flushPromises()
      expect(controller.conversationLookupFailed.peek()).toBe(false)
      expect(controller.currentConversationId.peek()).toBe(selected)
      expect(
        sentEvents(actor, ZookeeperManagerTransitions.CacheSetupAndConnect)
      ).toEqual([expect.objectContaining({ conversationId: selected })])
    }
  )

  it('ignores a late verification retry after choosing New chat', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const retry = Promise.withResolvers<boolean>()
    const { actor, controller } = createHarness({
      actorState: 'await',
      scoped: true,
      storeGet: Promise.resolve('saved'),
      canResumeConversation: vi
        .fn()
        .mockRejectedValueOnce(new Error('Offline'))
        .mockReturnValueOnce(retry.promise),
    })
    await waitFor(() =>
      expect(controller.conversationLookupFailed.value).toBe(true)
    )
    controller.reconnect()
    await controller.startConversation()
    retry.resolve(true)
    await flushPromises()
    expect(controller.currentConversationId.value).toBeUndefined()
    expect(
      sentEvents(actor, ZookeeperManagerTransitions.CacheSetupAndConnect)
    ).toEqual([expect.objectContaining({ conversationId: undefined })])
  })

  it('waits for the saved conversation lookup and for the browser to be online', async () => {
    online = false
    const lookup = Promise.withResolvers<string | undefined>()
    const { actor } = createHarness({
      actorState: 'ready-await',
      storeGet: lookup.promise,
    })

    expect(actor.send).toHaveBeenCalledWith({
      type: ZookeeperManagerTransitions.NetworkOffline,
    })
    expect(
      sentEvents(actor, ZookeeperManagerTransitions.CacheSetupAndConnect)
    ).toHaveLength(0)

    lookup.resolve('saved-conversation')
    await flushPromises()

    expect(
      sentEvents(actor, ZookeeperManagerTransitions.CacheSetupAndConnect)
    ).toHaveLength(0)

    online = true
    window.dispatchEvent(new Event('online'))

    expect(
      sentEvents(actor, ZookeeperManagerTransitions.CacheSetupAndConnect)
    ).toEqual([
      expect.objectContaining({
        conversationId: 'saved-conversation',
        type: ZookeeperManagerTransitions.CacheSetupAndConnect,
      }),
    ])
  })

  it('does not connect to a stored nil conversation', async () => {
    const { actor } = createHarness({
      actorState: 'ready-await',
      storeGet: Promise.resolve(uuidNIL),
    })

    await flushPromises()

    expect(
      sentEvents(actor, ZookeeperManagerTransitions.CacheSetupAndConnect)
    ).toHaveLength(0)
  })

  it('starts without a saved conversation when its lookup fails', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const lookup = Promise.withResolvers<string | undefined>()
    const { actor, controller } = createHarness({
      actorState: 'ready-await',
      storeGet: lookup.promise,
    })
    lookup.reject(new Error('Cannot read project.toml'))
    await flushPromises()
    expect(controller.showManualConnect.value).toBe(false)
    expect(
      sentEvents(actor, ZookeeperManagerTransitions.CacheSetupAndConnect)
    ).toEqual([expect.objectContaining({ conversationId: undefined })])
    consoleError.mockRestore()
  })

  it('does not repeat setup while the actor waits for auth hydration', async () => {
    const { actor } = createHarness({
      actorState: 'ready-await',
      actorContext: {
        cachedSetup: {},
      },
    })

    await flushPromises()

    expect(
      sentEvents(actor, ZookeeperManagerTransitions.CacheSetupAndConnect)
    ).toHaveLength(0)
  })

  it('allows a manual reconnect after setup reached a terminal error', () => {
    const { actor, controller } = createHarness({
      actorContext: {
        cachedSetup: {},
        conversationId: 'active-conversation',
      },
      initialProjectId: undefined,
    })

    controller.reconnect()

    expect(
      sentEvents(actor, ZookeeperManagerTransitions.CacheSetupAndConnect)
    ).toEqual([
      expect.objectContaining({
        conversationId: 'active-conversation',
        type: ZookeeperManagerTransitions.CacheSetupAndConnect,
      }),
    ])
  })

  it('refreshes billing access before reconnecting', () => {
    const { actor, billingSend, controller } = createHarness({
      actorContext: { conversationId: 'active-conversation' },
      initialProjectId: undefined,
    })

    controller.checkBillingAccess()

    expect(billingSend).toHaveBeenCalledWith({
      type: BillingTransition.Update,
      apiToken: 'initial-token',
    })
    expect(
      sentEvents(actor, ZookeeperManagerTransitions.CacheSetupAndConnect)
    ).toHaveLength(1)
  })

  it('reconnects abrupt closures after a delay and supports manual reconnect', () => {
    vi.useFakeTimers()
    const { actor, controller } = createHarness({
      actorContext: { conversationId: 'active-conversation' },
      initialProjectId: undefined,
    })

    actor.emit('other', {
      abruptlyClosed: true,
      conversationId: 'active-conversation',
    })
    vi.advanceTimersByTime(2999)
    expect(
      sentEvents(actor, ZookeeperManagerTransitions.CacheSetupAndConnect)
    ).toHaveLength(0)

    vi.advanceTimersByTime(1)
    expect(
      sentEvents(actor, ZookeeperManagerTransitions.CacheSetupAndConnect)
    ).toHaveLength(1)

    online = false
    window.dispatchEvent(new Event('offline'))
    expect(controller.showManualConnect.value).toBe(true)

    controller.reconnect()

    expect(controller.showManualConnect.value).toBe(false)
    expect(
      sentEvents(actor, ZookeeperManagerTransitions.CacheSetupAndConnect)
    ).toHaveLength(2)
  })

  it('keeps the STEP prompt out of the previous chat summary', async () => {
    const { controller, actor, executingEditor, kclManager } = createHarness({
      scoped: true,
      actorState: 'ready-await',
      actorContext: { conversationId: 'previous' },
    })
    executingEditor.value = kclManager
    await flushPromises()
    actor.emit('ready-await', { conversationId: 'previous' })
    await flushPromises()
    expect(controller.currentConversationId.value).toBe('previous')
    const seen: string[] = []
    const stop = controller.conversationDetails.subscribe((details) => {
      const summary = details.get('previous')?.summary
      if (summary) seen.push(summary)
    })
    const first = {
      text: 'Reconstruct the attached STEP file',
      attachments: [new File(['part'], 'cube.stp', { type: 'model/step' })],
    }
    await controller.startConversation(first)
    actor.emit('await')
    await flushPromises()
    actor.emit('ready-await', { conversationId: 'new' })
    await vi.waitFor(() =>
      expect(
        sentEvents(actor, ZookeeperManagerTransitions.MessageSend)
      ).toHaveLength(1)
    )
    stop()
    expect(seen).not.toContain(first.text)
  })

  it.each(['stay', 'switch projects'])(
    'sends the STEP only once the new project chat is ready (%s)',
    async (action) => {
      let tab: string | undefined = 'bracket-tab'
      const { controller, actor, executingEditor, kclManager, projectSignal } =
        createHarness({
          scoped: true,
          actorState: 'ready-await',
          actorContext: { conversationId: 'previous' },
          clientCommands: {
            advertise: vi.fn(),
            handleRequest: vi.fn(),
            currentTabId: () => tab,
          },
        })
      executingEditor.value = kclManager
      await flushPromises()
      const file = new File(['part'], 'part.step', { type: 'model/step' })
      const first = { text: 'Reconstruct this part', attachments: [file] }
      await controller.startConversation(first)
      expect(controller.hasPendingWork.value).toBe(true)
      await expect(controller.startConversation(first)).rejects.toThrow()
      if (action === 'switch projects') {
        tab = undefined
        projectSignal.value = undefined
      }
      actor.emit('await')
      await flushPromises()
      const sent = () =>
        sentEvents(actor, ZookeeperManagerTransitions.MessageSend)
      expect(sent()).toHaveLength(0)
      actor.emit('ready-await', { conversationId: 'new' })
      await vi.waitFor(() => expect(sent()).toHaveLength(1))
      expect(sent()[0]).toMatchObject({
        prompt: first.text,
        additionalFiles: [file],
        originTabId: 'bracket-tab',
        fileSelectedDuringPrompting: {
          entry: { path: kclManager.path },
        },
      })
    }
  )

  it('leaves a running chat alone when asked to start a conversion', async () => {
    const { controller, actor } = createHarness({
      actorState: 'ready-await',
      actorContext: { awaitingResponse: true },
    })
    await expect(
      controller.startConversation({ text: 'Convert to KCL', attachments: [] })
    ).rejects.toThrow('Wait for Zookeeper')
    expect(
      sentEvents(actor, ZookeeperManagerTransitions.ConversationClose)
    ).toHaveLength(0)
  })

  it('starts fresh on reload even when the previous chat is still in history', async () => {
    const { actor, controller } = createHarness({
      actorState: 'await',
      scoped: true,
      savedHistory: ['earlier', 'missing'],
    })
    await flushPromises()
    expect(controller.conversationIds.value).toEqual(['earlier', 'missing'])
    expect(
      sentEvents(actor, ZookeeperManagerTransitions.CacheSetupAndConnect)
    ).toEqual([expect.objectContaining({ conversationId: undefined })])
  })

  it('starts one fresh conversation while preserving saved history', async () => {
    const lookup = Promise.withResolvers<string | undefined>()
    const { actor, controller, conversationStore } = createHarness({
      actorContext: { awaitingResponse: true },
      storeGet: lookup.promise,
    })
    controller.sendOrQueue('queued before switching', undefined, [])
    await controller.startConversation()
    expect(conversationStore.clearActiveConversation).toHaveBeenCalledWith(
      projectId
    )
    lookup.resolve(undefined)

    expect(controller.isClearingChat.value).toBe(true)
    expect(conversationStore.saveProjectConversationId).not.toHaveBeenCalled()
    expect(
      sentEvents(actor, ZookeeperManagerTransitions.ConversationClose)
    ).toHaveLength(1)

    actor.emit('await')
    await flushPromises()

    expect(controller.queue.value).toHaveLength(0)
    expect(controller.isClearingChat.value).toBe(false)
    expect(workerMocks.processors[0].reset).toHaveBeenCalledOnce()
    expect(workerMocks.histories[0].reset).toHaveBeenCalledOnce()
    expect(
      sentEvents(actor, ZookeeperManagerTransitions.CacheSetupAndConnect)
    ).toEqual([
      expect.objectContaining({
        conversationId: undefined,
        type: ZookeeperManagerTransitions.CacheSetupAndConnect,
      }),
    ])
  })

  it('does not let an old-conversation snapshot cancel a switch', async () => {
    const { actor, controller, conversationStore } = createHarness()
    await controller.startConversation()
    actor.emit('other', {
      conversation: { exchanges: [] },
      conversationId: 'old-conversation',
    })

    expect(controller.isClearingChat.value).toBe(true)
    expect(conversationStore.saveProjectConversationId).not.toHaveBeenCalled()
    expect(
      sentEvents(actor, ZookeeperManagerTransitions.ConversationClose)
    ).toHaveLength(1)
  })

  it('cancels a prompt being collected when a conversation switch starts', async () => {
    const collectedFiles = Promise.withResolvers<[]>()
    projectFilesMocks.collect.mockReturnValueOnce(collectedFiles.promise)
    const { actor, controller } = createHarness({ actorState: 'ready-await' })

    controller.sendOrQueue('do not send this', undefined, [])
    await controller.startConversation()
    collectedFiles.resolve([])
    await flushPromises()

    expect(
      sentEvents(actor, ZookeeperManagerTransitions.MessageSend)
    ).toHaveLength(0)

    actor.emit('await')
    await flushPromises()

    expect(controller.queue.value).toHaveLength(0)
    expect(
      sentEvents(actor, ZookeeperManagerTransitions.MessageSend)
    ).toHaveLength(0)
  })

  it('does not let a stalled old collection block the fresh conversation', async () => {
    const oldCollection = Promise.withResolvers<[]>()
    projectFilesMocks.collect.mockReturnValueOnce(oldCollection.promise)
    const { actor, controller } = createHarness({ actorState: 'ready-await' })

    controller.sendOrQueue('old prompt', undefined, [])
    await controller.startConversation()
    actor.emit('await')
    await flushPromises()
    actor.emit('ready-await')

    controller.sendOrQueue('fresh prompt', undefined, [])

    await vi.waitFor(() => {
      expect(projectFilesMocks.collect).toHaveBeenCalledTimes(2)
      expect(
        sentEvents(actor, ZookeeperManagerTransitions.MessageSend)
      ).toEqual([expect.objectContaining({ prompt: 'fresh prompt' })])
    })
  })

  it('cancels an interrupted-turn collection when a conversation switch starts', async () => {
    const collectedFiles = Promise.withResolvers<[]>()
    projectFilesMocks.collect.mockReturnValueOnce(collectedFiles.promise)
    const { actor, controller } = createHarness()
    actor.emit('wait-for-continue-check', {
      conversation: interruptedConversation,
    })
    controller.resumeInterruptedTurn()

    await controller.startConversation()
    collectedFiles.resolve([])
    await flushPromises()

    expect(
      sentEvents(actor, ZookeeperManagerStates.ContinueCheck)
    ).toHaveLength(0)
  })

  it('drops a stale ContinueCheck after project ownership changes', async () => {
    const collectedFiles = Promise.withResolvers<[]>()
    projectFilesMocks.collect.mockReturnValueOnce(collectedFiles.promise)
    const harness = createHarness()

    harness.actor.emit('wait-for-continue-check', {
      conversation: interruptedConversation,
    })
    harness.controller.resumeInterruptedTurn()
    expect(projectFilesMocks.collect).toHaveBeenCalledOnce()

    harness.zdsProject.projectIORefSignal.value = {
      ...harness.project,
      path: '/projects/other',
    }
    collectedFiles.resolve([])
    await flushPromises()

    expect(
      sentEvents(harness.actor, ZookeeperManagerStates.ContinueCheck)
    ).toHaveLength(0)
  })

  it('offers manual retry when automatic resume cannot collect project files', async () => {
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined)
    projectFilesMocks.collect
      .mockRejectedValueOnce(new Error('could not collect files'))
      .mockResolvedValueOnce([])
    const { actor, controller } = createHarness()

    actor.emit('ready', {
      awaitingResponse: true,
      conversation: interruptedConversation,
    })
    actor.emit('await', {
      abruptlyClosed: true,
      conversation: interruptedConversation,
    })
    actor.emit('wait-for-continue-check', {
      conversation: interruptedConversation,
    })
    await flushPromises()

    expect(projectFilesMocks.collect).toHaveBeenCalledOnce()
    expect(controller.isResumingInterruptedTurn.value).toBe(false)

    controller.resumeInterruptedTurn()
    await flushPromises()

    expect(projectFilesMocks.collect).toHaveBeenCalledTimes(2)
    expect(
      sentEvents(actor, ZookeeperManagerStates.ContinueCheck)
    ).toHaveLength(1)
    expect(consoleError).toHaveBeenCalled()
  })

  it.each([
    {
      name: 'completed',
      response: { end_of_stream: { whole_response: 'Done.' } },
    },
    {
      name: 'failed',
      response: { error: { detail: 'Request failed.' } },
    },
  ])(
    'continues a $name restored turn without collecting files',
    ({ response }) => {
      const { actor } = createHarness()
      const conversation = {
        exchanges: [
          {
            request: { type: 'user', content: 'finish the bracket' },
            responses: [response],
            deltasAggregated: '',
          },
        ],
      } as SnapshotContext['conversation']

      actor.emit('wait-for-continue-check', { conversation })

      expect(projectFilesMocks.collect).not.toHaveBeenCalled()
      expect(sentEvents(actor, ZookeeperManagerStates.ContinueCheck)).toEqual([
        {
          type: ZookeeperManagerStates.ContinueCheck,
          projectName: 'bracket',
          projectId: `local:${projectId}`,
          projectFiles: [],
        },
      ])
    }
  )

  it('requires a new Resume click if a saved chat reopened without its file', async () => {
    const { controller, actor, executingEditor, kclManager } = createHarness({
      scoped: true,
      initialConversationId: 'earlier',
      savedHistory: ['earlier'],
    })
    actor.emit('wait-for-continue-check', {
      conversationId: 'earlier',
      conversation: interruptedConversation,
    })
    controller.resumeInterruptedTurn()
    expect(controller.isResumingInterruptedTurn.peek()).toBe(false)
    expect(controller.hasPendingWork.peek()).toBe(false)
    executingEditor.value = kclManager
    await flushPromises()
    expect(projectFilesMocks.collect).not.toHaveBeenCalled()
    controller.resumeInterruptedTurn()
    await vi.waitFor(() =>
      expect(
        sentEvents(actor, ZookeeperManagerStates.ContinueCheck)
      ).toHaveLength(1)
    )
  })

  it.for(['before setup', 'during paging'])(
    'explains how to retry drawer Resume %s without sending for an unknown prompt',
    async (timing) => {
      const notice = vi.spyOn(toast, 'error').mockReturnValue('notice')
      const conversationId = 'bracket'
      const { controller, actor } = createHarness({
        actorContext: { conversationId },
      })
      const resume = () =>
        controller.runConversationAction(conversationId, { type: 'resume' })
      if (timing === 'before setup') resume()
      actor.emit('wait-for-continue-check', {
        conversationId,
        conversation: { exchanges: [{ responses: [], deltasAggregated: '' }] },
        replayNextCursor: 'older',
        replayPageRequestId: 'loading',
      })
      if (timing === 'during paging') resume()
      expect(notice).toHaveBeenCalledWith(
        expect.stringContaining('Resume'),
        expect.anything()
      )
      actor.emit('wait-for-continue-check', {
        conversationId,
        conversation: interruptedConversation,
      })
      expect(projectFilesMocks.collect).not.toHaveBeenCalled()
      resume()
      await vi.waitFor(() =>
        expect(
          sentEvents(actor, ZookeeperManagerStates.ContinueCheck)
        ).toHaveLength(1)
      )
    }
  )

  it.for([
    'cancel',
    'disconnect',
    'disconnect and cancel',
    'offline',
    'closing socket',
    'file write',
  ])(
    'handles %s for a drawer prompt during encoding before sending it',
    async (scenario) => {
      await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
      vi.stubGlobal('WebSocket', ControllableSetupWebSocket)
      const actor = createActor(zookeeperManagerMachine, {
        input: { apiToken: 'test' },
      }).start()
      onTestFinished(() => {
        actor.stop()
        vi.unstubAllGlobals()
        ControllableSetupWebSocket.instances.length = 0
      })
      managerMocks.create.mockReturnValueOnce(actor)
      const { controller } = createHarness()
      const socket = await vi.waitUntil(() =>
        ControllableSetupWebSocket.instances.shift()
      )
      socket.open()
      await vi.waitUntil(() =>
        socket.sentPayloads.includes(JSON.stringify({ type: 'list_modes' }))
      )
      socket.receive({ conversation_id: { conversation_id: 'bracket' } })
      await vi.waitUntil(() =>
        actor.getSnapshot().matches(ZookeeperManagerStates.Ready)
      )
      const before = [...socket.sentPayloads]
      const bytes = Promise.withResolvers<ArrayBuffer>()
      const data = new Blob(['test'])
      const read = vi.spyOn(data, 'arrayBuffer').mockReturnValue(bytes.promise)
      projectFilesMocks.collect.mockResolvedValueOnce([
        { type: 'other', relPath: 'notes.md', data },
      ])
      controller.runConversationAction('bracket', {
        type: 'prompt',
        prompt: 'Change the width',
      })
      await vi.waitFor(() => expect(read).toHaveBeenCalledOnce())
      expect(controller.hasPendingWork.peek()).toBe(true)
      if (scenario === 'file write') {
        const processor = workerMocks.processors.at(-1)
        assert.isDefined(processor)
        processor.onQueueIdle()
        bytes.resolve(new ArrayBuffer(4))
        await vi.waitUntil(() => actor.getSnapshot().context.awaitingResponse)
        expect(projectFilesMocks.collect).toHaveBeenCalledTimes(2)
        expect(socket.sentPayloads).toHaveLength(before.length + 1)
        expect(controller.queue.peek()).toHaveLength(0)
        return
      }
      if (scenario !== 'cancel') {
        if (scenario === 'offline')
          actor.send({ type: ZookeeperManagerTransitions.NetworkOffline })
        else if (scenario === 'closing socket')
          socket.readyState = WebSocket.CLOSING
        else socket.closeWithCode(1006)
        bytes.resolve(new ArrayBuffer(4))
        if (scenario === 'closing socket') {
          await new Promise((resolve) => setTimeout(resolve, 0))
          expect(socket.sentPayloads).toEqual(before)
          socket.closeWithCode(1006)
        }
        await vi.waitUntil(
          () =>
            actor.getSnapshot().matches(S.Await) ||
            socket.sentPayloads.length > before.length
        )
        expect(actor.getSnapshot().matches(S.Await)).toBe(true)
        expect(controller.queue.peek().map((item) => item.text)).toEqual([
          'Change the width',
        ])
        const cancelled = scenario === 'disconnect and cancel'
        if (cancelled) controller.cancel()
        controller.reconnect()
        const retry = await vi.waitUntil(() =>
          ControllableSetupWebSocket.instances.shift()
        )
        retry.open()
        await vi.waitUntil(() =>
          retry.sentPayloads.includes(JSON.stringify({ type: 'list_modes' }))
        )
        retry.receive({ conversation_id: { conversation_id: 'bracket' } })
        await vi.waitUntil(() =>
          actor.getSnapshot().matches(ZookeeperManagerStates.Ready)
        )
        if (!cancelled)
          await vi.waitUntil(() => actor.getSnapshot().context.awaitingResponse)
        expect(socket.sentPayloads).toEqual(before)
        expect(
          actor.getSnapshot().context.conversation?.exchanges
        ).toHaveLength(cancelled ? 0 : 1)
        expect(controller.queue.peek()).toHaveLength(0)
        expect(controller.hasPendingWork.peek()).toBe(!cancelled)
        return
      }
      controller.cancel()
      bytes.resolve(new ArrayBuffer(4))
      await vi.waitUntil(() =>
        actor.getSnapshot().matches({
          [ZookeeperManagerStates.Ready]: {
            [ZookeeperManagerStates.Request]: S.Await,
          },
        })
      )
      expect(socket.sentPayloads).toEqual(before)
      expect(controller.hasPendingWork.peek()).toBe(false)
      expect(actor.getSnapshot().context.conversation?.exchanges).toHaveLength(
        0
      )
      controller.runConversationAction('bracket', {
        type: 'prompt',
        prompt: 'Next prompt',
      })
      await vi.waitUntil(() => actor.getSnapshot().context.awaitingResponse)
      expect(socket.sentPayloads).toHaveLength(before.length + 1)
      expect(
        actor.getSnapshot().context.conversation?.exchanges.at(-1)?.request
      ).toMatchObject({ content: 'Next prompt' })
    }
  )

  it('keeps manual resume for a turn interrupted before this session', async () => {
    const collectedFiles = Promise.withResolvers<[]>()
    projectFilesMocks.collect.mockReturnValueOnce(collectedFiles.promise)
    const { actor, controller } = createHarness()
    actor.emit('wait-for-continue-check', {
      conversation: interruptedConversation,
    })

    expect(projectFilesMocks.collect).not.toHaveBeenCalled()
    expect(controller.isResumingInterruptedTurn.value).toBe(false)

    controller.resumeInterruptedTurn()
    controller.resumeInterruptedTurn()

    expect(projectFilesMocks.collect).toHaveBeenCalledOnce()
    expect(controller.isResumingInterruptedTurn.value).toBe(true)

    collectedFiles.resolve([])
    await flushPromises()

    expect(sentEvents(actor, ZookeeperManagerStates.ContinueCheck)).toEqual([
      expect.objectContaining({
        engineApiCallId: 'engine-call-id',
        projectFiles: [],
        projectName: 'bracket',
      }),
    ])
    expect(controller.isResumingInterruptedTurn.value).toBe(false)
  })

  it.each([
    { resume: 'manual', dirty: true, saving: false, expected: 'width = 6' },
    { resume: 'second tab', dirty: true, saving: false, expected: 'width = 6' },
    {
      resume: 'second tab during file collection',
      dirty: true,
      saving: false,
      expected: 'width = 6',
    },
    ...[
      'second tab unsent',
      'second tab unsent read failure',
      'second tab unsent attachment failure',
      'second tab unsent peer during retry',
      'second tab unsent superseded',
      'second tab unsent superseded remove',
      'second tab unsent write during collection',
      'second tab unsent write during encoding',
      'second tab unsent pending write during encoding',
    ].map((resume) => ({
      resume,
      dirty: !resume.endsWith('failure') && !resume.includes('write during'),
      saving: false,
      expected: 'width = 6',
    })),
    {
      resume: 'second tab while encoding',
      dirty: true,
      saving: false,
      expected: 'width = 6',
    },
    {
      resume: 'second tab after rename',
      dirty: true,
      saving: false,
      expected: 'width = 6',
    },
    { resume: 'automatic', dirty: true, saving: false, expected: 'width = 6' },
    { resume: 'automatic', dirty: false, saving: true, expected: '' },
    { resume: 'automatic', dirty: false, saving: false, expected: 'width = 2' },
    ...[
      'write pending during collection',
      'write finished during collection',
      'write pending while encoding',
      'write pending history while encoding',
      'missing edit history timeout',
      'write finished while encoding',
    ].map((resume) => ({
      resume,
      dirty: false,
      saving: false,
      expected: 'width = 2',
    })),
    ...[
      'disconnect during collection',
      'disconnect while encoding',
      'disconnect closing while encoding',
      'superseded during collection',
      'too large during collection',
      'different replay',
      'completion before replay',
      'unidentified replay',
      'paged match',
      'paged setup two deltas match',
      'paged echo',
      'paged setup echo',
      'paged setup live prompt',
      'paged setup live prompt before replay',
      'paged setup live prompt also replayed',
      'paged delta failure',
      'paged delta timeout',
      'paged delta Resume',
      'paged delta changed',
      'paged delta match',
      'paged delta return after timeout',
      'paged delta result transfer after timeout',
      'paged cancel then Resume',
      'paged cancel then Reconnect',
      'paged reconnect',
      'paged different replay',
      'paged failure',
      'paged repeated cursor',
      'paged cancel',
      'paged completion',
      'paged new prompt',
      'echo during collection',
      'echo while encoding',
      'finish during collection',
      'finish while encoding',
      'error during collection',
      'second tab new prompt during collection',
      'second tab new prompt while encoding',
      'second tab new prompt while away',
      'second tab new prompt missing file',
      'other prompt during collection',
      'other prompt while encoding',
    ].map((resume) => ({
      resume,
      dirty: true,
      saving: false,
      expected: 'width = 6',
    })),
    {
      resume: 'replacement',
      dirty: false,
      saving: false,
      expected: 'width = 7',
    },
    { resume: 'offline cancel', dirty: false, saving: false, expected: '' },
    {
      resume: 'text replacement',
      dirty: true,
      saving: false,
      expected: 'width = 6',
    },
    {
      resume: 'edit on return',
      dirty: false,
      saving: false,
      expected: 'width = 2',
    },
    {
      resume: 'edit and leave again',
      dirty: false,
      saving: false,
      expected: 'width = 2',
    },
    {
      resume: 'rename on return',
      dirty: false,
      saving: false,
      expected: 'width = 2',
    },
    {
      resume: 'edit while encoding',
      dirty: false,
      saving: false,
      expected: 'width = 2',
    },
    {
      resume: 'steer while encoding',
      dirty: false,
      saving: false,
      expected: 'width = 2',
    },
    {
      resume: 'rename while encoding',
      dirty: false,
      saving: false,
      expected: 'width = 2',
    },
  ])(
    'retains a detached chat and resumes with the latest file ($resume, dirty $dirty, saving $saving)',
    async ({ resume, dirty, saving, expected }) => {
      const base = createHarness({ savedHistory: ['bracket'] })
      await base.controller.dispose()
      await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
      const replacement = resume.endsWith('replacement')
      const secondTab = resume.startsWith('second tab')
      const nextFile = secondTab
        ? 'part.kcl'
        : resume === 'text replacement'
          ? 'notes.md'
          : 'main.kcl'
      const name = replacement || secondTab ? 'part.kcl' : 'main.kcl'
      let file = {
        name,
        path: projectPath + '/' + name,
        children: null,
      }
      const projects = createProjectSessionService(
        base.dependencies.fileOperations
      )
      const other = {
        name: 'main.kcl',
        path: projectPath + '/main.kcl',
        children: null,
      }
      const opening = projects.openProject({
        contents: {
          path: projectPath,
          name: 'bracket',
          children: secondTab ? [file, other] : [file],
        },
        metadata: {
          title: 'bracket',
          readWriteAccess: true,
          defaultFile: secondTab ? other.name : nextFile,
        },
      })
      onTestFinished(() => projects.closeProject())
      const backing = createEditorDocument(saving ? '' : 'width = 6')
      onTestFinished(() => backing.dispose())
      const editor = {
        ...backing.document,
        id: Symbol(),
        src: signal(file.path),
        classification: signal(undefined),
        readOnly: signal(false),
      }
      base.readFile.mockResolvedValue(new TextEncoder().encode('width = 2'))
      vi.stubGlobal('WebSocket', ControllableSetupWebSocket)
      let origin = resume.startsWith('second tab unsent')
        ? 'previous-tab'
        : 'independent-tab:part'
      const capturePromptOrigin = vi.fn(() => {
        origin = 'independent-tab:part'
      })
      const clientCommands = {
        capturePromptOrigin,
        originTabId: () => origin,
        currentTabId: () =>
          lifetime.signal.aborted ? 'main-tab' : 'independent-tab:part',
        savingResults: signal(false),
        detach: vi.fn(),
        endTurn: () => {
          clientCommands.savingResults.value = false
        },
        advertise: vi.fn(),
        handleRequest: vi.fn(),
      }
      const actor = createActor(zookeeperManagerMachine, {
        input: { apiToken: 'test', clientCommands },
      }).start()
      onTestFinished(() => {
        actor.stop()
        vi.unstubAllGlobals()
        ControllableSetupWebSocket.instances.length = 0
      })
      managerMocks.create.mockReturnValueOnce(actor)
      const connections = createProjectConnections(new ProjectWriteLocks())
      onTestFinished(() => connections.dispose())
      const lifetime = new AbortController()
      let ownsOpening = () => false
      const attach = (view: AbortController, alternate = false) =>
        connections.connect(
          {
            ...base.dependencies,
            background: undefined,
            initialConversationId: 'bracket',
            connectCommands: (_, owns) => {
              ownsOpening = owns
              return clientCommands
            },
            opening,
            refreshOpening: async () => {},
            savedRevision: () => undefined,
            projectHost: {
              identity: () => opening,
              project: () => base.project,
              activeEditor: () => undefined,
              activeFile: () => (alternate ? other : file),
              activeSource: () =>
                alternate
                  ? { file: other, code: 'width = 99' }
                  : { file, code: editor.contents.value },
              documents: () => ({
                editors: [editor],
                saving: {
                  state: () => signal({ dirty, saving }),
                  lastFocusedEditor: signal(editor),
                  save: vi.fn(),
                  adopt: vi.fn(),
                  withSourceLock: (_, run) => run(),
                },
              }),
            },
          },
          createZookeeperSessionController,
          view.signal,
          () => projects.retain(opening)
        )
      const controller = await attach(lifetime)
      assert.isDefined(controller)
      if (resume === 'paged delta return after timeout') {
        // The Home tab outlives the background controller and its write lease.
        const release = projects.retain(opening)
        if (release instanceof Error) throw release
        onTestFinished(release)
      }
      const dispose = vi.spyOn(controller, 'dispose')
      const send = vi.spyOn(actor, 'send')
      const user = {
        type: 'user',
        content: 'finish the bracket',
        correlation_id: 'request-id',
      }
      const newPrompt = { ...user, correlation_id: 'another-prompt' }
      const progress = encodeReplayMessage(
        resume.startsWith('paged delta')
          ? { delta: { delta: 'Working' } }
          : {
              reasoning: { type: 'text', content: 'Working' },
            }
      )
      const connect = async (replay: boolean, replayed = user) => {
        const socket = await vi.waitUntil(() =>
          ControllableSetupWebSocket.instances.shift()
        )
        socket.open()
        await vi.waitUntil(() =>
          socket.sentPayloads.includes(JSON.stringify({ type: 'list_modes' }))
        )
        if (replay && resume.startsWith('paged ')) {
          if (resume === 'paged setup live prompt before replay')
            socket.receive(newPrompt)
          socket.receive({
            replay_page: {
              conversation_id: 'bracket',
              messages:
                resume === 'paged setup live prompt also replayed'
                  ? [encodeReplayMessage(newPrompt), progress]
                  : [progress],
              next_cursor: 'older',
            },
          })
          if (resume === 'paged setup echo') socket.receive(user)
          if (resume === 'paged setup two deltas match') {
            socket.receive({ delta: { delta: 'Checking ' } })
            socket.receive({ delta: { delta: 'both files' } })
          }
          if (
            resume === 'paged setup live prompt' ||
            resume === 'paged setup live prompt also replayed'
          ) {
            socket.receive(newPrompt)
            socket.receive({ delta: { delta: 'Checking the file' } })
          }
        } else if (replay) {
          if (resume === 'completion before replay')
            socket.receive({
              end_of_stream: { whole_response: 'Already finished.' },
            })
          const prompt =
            resume === 'different replay'
              ? newPrompt
              : resume === 'unidentified replay'
                ? { ...user, correlation_id: undefined }
                : replayed
          socket.receive({
            replay: { messages: [encodeReplayMessage(prompt)] },
          })
        }
        socket.receive({ conversation_id: { conversation_id: 'bracket' } })
        return socket
      }
      const files =
        Promise.withResolvers<
          { type: 'other'; relPath: string; data: Blob }[]
        >()
      projectFilesMocks.collect.mockReturnValue(files.promise)
      let socket = await connect(resume === 'manual')
      if (resume === 'second tab during file collection') {
        await vi.waitUntil(() =>
          actor.getSnapshot().matches(ZookeeperManagerStates.Ready)
        )
        controller.sendOrQueue('Check this part', undefined, [])
        await vi.waitFor(() =>
          expect(projectFilesMocks.collect).toHaveBeenCalled()
        )
        lifetime.abort()
        const returning = new AbortController()
        expect(await attach(returning, true)).toBe(controller)
        files.resolve([])
        await vi.waitUntil(() => actor.getSnapshot().context.awaitingResponse)
        expect(capturePromptOrigin).toHaveBeenCalledWith(
          expect.any(String),
          'bracket',
          'independent-tab:part'
        )
        expect(projectFilesMocks.collect).toHaveBeenLastCalledWith(
          expect.objectContaining({
            selectedFilePath: file.path,
            selectedFileContents: expected,
          })
        )
        const sent = socket.sentPayloads.at(-1)
        assert.instanceOf(sent, Uint8Array)
        expect(decode(sent)).toMatchObject({ active_file: file.name })
        returning.abort()
        return
      }
      if (resume.startsWith('second tab unsent')) {
        await vi.waitUntil(() =>
          actor.getSnapshot().matches(ZookeeperManagerStates.Ready)
        )
        const attachment = new File(['part'], 'part.txt')
        const bytes = Promise.withResolvers<ArrayBuffer>()
        const read = vi
          .spyOn(attachment, 'arrayBuffer')
          .mockReturnValueOnce(bytes.promise)
        const prompt = 'Check this part'
        const recentChats = () =>
          listProjectConversations(
            {
              path: projectPath,
              controller,
              catalog: new Map(),
              preparingPrompts: new Map(),
            },
            new Map()
          )
        files.resolve([])
        controller.sendOrQueue(prompt, undefined, [attachment])
        await vi.waitFor(() => expect(read).toHaveBeenCalledOnce())
        expect(projectFilesMocks.collect).toHaveBeenCalledWith(
          expect.objectContaining({
            selectedFilePath: file.path,
            selectedFileContents: expected,
          })
        )
        lifetime.abort()
        projects.suspend()
        const superseded = resume.includes('unsent superseded')
        socket.closeWithCode(
          superseded ? ZOOKEEPER_RESUME_SUPERSEDED_CLOSE_CODE : 1006
        )
        bytes.resolve(new ArrayBuffer(4))
        const returning = new AbortController()
        const reattach = async () => {
          projects.openProject(opening.project.peek(), { reuse: true })
          expect(await attach(returning, true)).toBe(controller)
        }
        const fail = resume.endsWith('failure')
        const encodingFailure = resume.endsWith('attachment failure')
        const peer = resume.endsWith('peer during retry')
        const retryBytes = Promise.withResolvers<ArrayBuffer>()
        const writing = resume.includes('write during')
        const collecting = resume.endsWith('during collection')
        const retryFiles = Promise.withResolvers<[]>()
        if (collecting)
          projectFilesMocks.collect.mockReturnValueOnce(retryFiles.promise)
        if (peer || (writing && !collecting))
          read.mockReturnValueOnce(retryBytes.promise)
        if (fail) {
          vi.spyOn(console, 'error').mockImplementation(() => {})
          if (encodingFailure)
            read.mockRejectedValueOnce(new Error('Cannot read attachment'))
          else
            base.readFile.mockRejectedValueOnce(
              new Error('Cannot read part.kcl')
            )
        } else if (!writing) await reattach()
        controller.reconnect()
        const retry = await connect(false)
        if (superseded) {
          await vi.waitUntil(() =>
            actor.getSnapshot().matches(ZookeeperManagerStates.Ready)
          )
          expect(dispose).not.toHaveBeenCalled()
          expect(controller.queue.peek()).toMatchObject([
            {
              text: prompt,
              attachments: [attachment],
              preparationFailed: true,
            },
          ])
          expect(read).toHaveBeenCalledOnce()
          const queued = controller.queue.peek()[0]
          expect(recentChats()).toContainEqual(
            expect.objectContaining({
              id: 'bracket',
              label: prompt,
              status: 'error',
            })
          )
          if (resume.endsWith('remove')) {
            controller.removeQueued(queued.id)
            expect(controller.hasPendingWork.peek()).toBe(false)
            expect(controller.queue.peek()).toHaveLength(0)
            expect(recentChats()).toHaveLength(0)
            return
          }
          controller.steer(queued.id)
        }
        if (writing) {
          if (collecting)
            await vi.waitFor(() =>
              expect(projectFilesMocks.collect).toHaveBeenCalledTimes(2)
            )
          else await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2))
          expect(projectFilesMocks.collect).toHaveBeenLastCalledWith(
            expect.objectContaining({ selectedFileContents: 'width = 2' })
          )
          const before = [...retry.sentPayloads]
          const processor = workerMocks.processors.at(-1)
          assert.isDefined(processor)
          if (collecting)
            retry.receive({ ...newPrompt, active_file: file.name })
          processor.hasPendingRequests = true
          retry.receive({ reasoning: { type: 'text', content: 'Writing' } })
          if (collecting)
            retry.receive({
              end_of_stream: { whole_response: 'Finished writing.' },
            })
          const finishWrite = () => {
            base.readFile.mockResolvedValue(
              new TextEncoder().encode('width = 8')
            )
            processor.hasPendingRequests = false
            processor.onQueueIdle()
          }
          const pending = resume.includes('pending write')
          if (!pending) finishWrite()
          retryFiles.resolve([])
          retryBytes.resolve(new ArrayBuffer(4))
          if (pending) {
            await new Promise((resolve) => setTimeout(resolve, 0))
            expect(retry.sentPayloads).toEqual(before)
            expect(controller.hasPendingWork.peek()).toBe(true)
            finishWrite()
          }
          await vi.waitUntil(() => actor.getSnapshot().context.awaitingResponse)
          expect(projectFilesMocks.collect).toHaveBeenLastCalledWith(
            expect.objectContaining({
              selectedFilePath: file.path,
              selectedFileContents: 'width = 8',
            })
          )
          expect(retry.sentPayloads).toHaveLength(before.length + 1)
          expect(controller.queue.peek()).toHaveLength(0)
          expect(dispose).not.toHaveBeenCalled()
          return
        }
        if (peer) {
          await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2))
          const before = [...retry.sentPayloads]
          retry.receive({ ...newPrompt, active_file: other.name })
          retryBytes.resolve(new ArrayBuffer(4))
          await new Promise((resolve) => setTimeout(resolve, 0))
          expect(retry.sentPayloads).toEqual(before)
          expect(controller.queue.peek()).toMatchObject([
            { text: prompt, attachments: [attachment] },
          ])
          expect(
            actor.getSnapshot().context.conversation?.exchanges
          ).toHaveLength(1)
          retry.receive({
            end_of_stream: { whole_response: 'Finished the peer turn.' },
          })
          await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(3))
          expect(
            actor.getSnapshot().context.conversation?.exchanges[0]
          ).toMatchObject({
            request: newPrompt,
            deltasAggregated: 'Finished the peer turn.',
          })
        }
        if (fail) {
          await vi.waitFor(() => {
            if (encodingFailure) expect(read).toHaveBeenCalledTimes(2)
            else expect(base.readFile).toHaveBeenCalledWith(file.path)
          })
          await flushPromises()
          expect(dispose).not.toHaveBeenCalled()
          expect(controller.queue.peek()).toMatchObject([
            { text: prompt, attachments: [attachment] },
          ])
          expect(recentChats()).toContainEqual(
            expect.objectContaining({
              id: 'bracket',
              label: prompt,
              status: 'error',
            })
          )
          await reattach()
          controller.steer(controller.queue.peek()[0].id)
        }
        await vi.waitUntil(() => actor.getSnapshot().context.awaitingResponse)
        expect(projectFilesMocks.collect).toHaveBeenLastCalledWith(
          expect.objectContaining({
            selectedFilePath: file.path,
            selectedFileContents: fail ? 'width = 2' : expected,
          })
        )
        const sent: unknown = retry.sentPayloads.at(-1)
        assert.instanceOf(sent, Uint8Array)
        expect(decode(sent)).toMatchObject({
          active_file: file.name,
          content: prompt,
          additional_files: [{ name: attachment.name }],
        })
        expect(capturePromptOrigin).toHaveBeenLastCalledWith(
          expect.any(String),
          'bracket',
          'independent-tab:part'
        )
        expect(controller.queue.peek()).toHaveLength(0)
        expect(read).toHaveBeenCalledTimes(encodingFailure || peer ? 3 : 2)
        return
      }
      if (resume === 'manual') {
        await vi.waitUntil(() =>
          actor
            .getSnapshot()
            .matches(ZookeeperManagerStates.WaitForContinueCheck)
        )
        controller.resumeInterruptedTurn()
        expect(capturePromptOrigin).toHaveBeenCalledWith(
          'request-id',
          'bracket'
        )
        expect(controller.hasPendingWork.peek()).toBe(true)
      } else {
        await vi.waitUntil(() =>
          actor.getSnapshot().matches(ZookeeperManagerStates.Ready)
        )
        socket.receive(user)
        await vi.waitUntil(() => controller.hasPendingWork.peek())
      }
      lifetime.abort()
      projects.suspend()
      expect(ownsOpening()).toBe(true)
      const partialResult =
        resume === 'paged delta result transfer after timeout'
      if (partialResult) clientCommands.savingResults.value = true
      const main = projectPath + '/' + nextFile
      if (replacement) {
        projects.applyFileMutation(opening, {
          type: 'deleted',
          path: file.path,
        })
        projects.applyFileMutation(opening, { type: 'created', path: main })
        if (resume === 'text replacement') editor.src.value = main
        base.readFile.mockImplementation(async (path) => {
          if (path !== main)
            throw Object.assign(new Error('Missing file'), { code: 'ENOENT' })
          return new TextEncoder().encode('width = 7')
        })
      }
      if (resume !== 'manual') {
        socket.closeWithCode(1006)
        if (resume === 'offline cancel') {
          controller.cancel()
          expect(controller.hasPendingWork.peek()).toBe(false)
          await vi.waitFor(() => expect(dispose).toHaveBeenCalledOnce())
          return
        }
        controller.reconnect()
        await flushPromises()
        expect(actor.getSnapshot().matches(ZookeeperManagerStates.Setup)).toBe(
          true
        )
        expect(controller.isResumingInterruptedTurn.peek()).toBe(true)
        expect(dispose).not.toHaveBeenCalled()
        if (resume === 'missing edit history timeout') {
          const processor = workerMocks.processors.at(-1)
          assert.isDefined(processor)
          processor.awaitingEditHistory = true
          vi.useFakeTimers()
          try {
            socket = await connect(true)
            await vi.advanceTimersByTimeAsync(ZOOKEEPER_REPLAY_PAGE_TIMEOUT_MS)
            expect(projectFilesMocks.collect).not.toHaveBeenCalled()
            expect(controller.hasPendingWork.peek()).toBe(true)
            expect(controller.showManualConnect.peek()).toBe(true)
            expect(actor.getSnapshot().context.abruptlyClosed).toBe(true)
          } finally {
            vi.useRealTimers()
          }
          processor.awaitingEditHistory = false
          controller.reconnect()
        }
        socket = await connect(true)
        expect(capturePromptOrigin).not.toHaveBeenCalled()
        if (resume.startsWith('paged setup live prompt')) {
          await vi.waitUntil(
            () => !actor.getSnapshot().matches(ZookeeperManagerStates.Setup)
          )
          if (resume !== 'paged setup live prompt also replayed') {
            // Until the original prompt arrives, this could be a delayed
            // echo from an earlier turn rather than a new prompt.
            const request_id = await vi.waitUntil(
              () => actor.getSnapshot().context.replayPageRequestId
            )
            expect(controller.hasPendingWork.peek()).toBe(true)
            expect(projectFilesMocks.collect).not.toHaveBeenCalled()
            socket.receive({
              replay_page: {
                conversation_id: 'bracket',
                request_id,
                messages: [encodeReplayMessage(user)],
              },
            })
          }
          expect(actor.getSnapshot().context.awaitingResponse).toBe(true)
          if (resume === 'paged setup live prompt also replayed')
            expect(
              actor.getSnapshot().context.conversation?.exchanges
            ).toHaveLength(1)
          expect(
            actor.getSnapshot().context.conversation?.exchanges.at(-1)?.request
          ).toMatchObject(newPrompt)
          expect(controller.hasPendingWork.peek()).toBe(true)
          expect(dispose).not.toHaveBeenCalled()
          expect(projectFilesMocks.collect).not.toHaveBeenCalled()
          expect(socket.sentPayloads).not.toContain(
            JSON.stringify({ type: 'system', command: 'continue' })
          )
          socket.receive({ end_of_stream: { whole_response: 'Finished.' } })
          await vi.waitFor(() => expect(dispose).toHaveBeenCalledOnce())
          return
        }
        if (resume.startsWith('paged ')) {
          const nextRequest = async () => {
            await vi.waitUntil(
              () =>
                actor.getSnapshot().context.replayPageRequestId ||
                dispose.mock.calls.length
            )
            expect(dispose).not.toHaveBeenCalled()
            expect(controller.isResumingInterruptedTurn.peek()).toBe(true)
            expect(projectFilesMocks.collect).not.toHaveBeenCalled()
            const id = actor.getSnapshot().context.replayPageRequestId
            assert.isDefined(id)
            return id
          }
          const first = await nextRequest()
          if (resume === 'paged reconnect') {
            socket.closeWithCode(1006)
            controller.reconnect()
            socket = await connect(true)
          } else {
            socket.receive({
              replay_page: {
                conversation_id: 'bracket',
                request_id: first,
                messages: [progress],
                next_cursor: 'oldest',
              },
            })
          }
          const request_id = await nextRequest()
          expect(request_id).not.toBe(first)
          if (resume === 'paged echo') socket.receive(user)
          if (partialResult) {
            actor.send({
              type: ZookeeperManagerTransitions.ReplayPageTimeout,
              requestId: request_id,
            })
            await flushPromises()
            expect(controller.isResumingInterruptedTurn.peek()).toBe(false)
            expect(dispose).not.toHaveBeenCalled()
            expect(controller.savingResults?.peek()).toBe(true)
            expect(controller.hasPendingWork.peek()).toBe(true)
            projects.openProject(opening.project.peek(), { reuse: true })
            const view = new AbortController()
            onTestFinished(() => view.abort())
            expect(await attach(view)).toBe(controller)
            controller.cancel()
            expect(controller.savingResults?.peek()).toBe(false)
            expect(controller.hasPendingWork.peek()).toBe(false)
            view.abort()
            await vi.waitFor(() => expect(dispose).toHaveBeenCalledOnce())
            return
          }
          if (resume === 'paged delta return after timeout') {
            actor.send({
              type: ZookeeperManagerTransitions.ReplayPageTimeout,
              requestId: request_id,
            })
            await vi.waitFor(() => expect(dispose).toHaveBeenCalledOnce())
            const fresh = createActor(zookeeperManagerMachine, {
              input: { apiToken: 'test' },
            }).start()
            onTestFinished(() => {
              fresh.stop()
            })
            managerMocks.create.mockReturnValueOnce(fresh)
            const view = new AbortController()
            onTestFinished(() => view.abort())
            projects.openProject(opening.project.peek(), { reuse: true })
            const reopened = await attach(view)
            assert.isDefined(reopened)
            expect(reopened).not.toBe(controller)
            socket = await connect(true)
            await vi.waitUntil(() => fresh.getSnapshot().context.conversation)
            expect(hasStartedConversation(reopened)).toBe(true)
            const retry = fresh.getSnapshot().context.replayPageRequestId
            assert.isDefined(retry)
            reopened.resumeInterruptedTurn()
            expect(projectFilesMocks.collect).not.toHaveBeenCalled()
            socket.receive({
              replay_page: {
                conversation_id: 'bracket',
                request_id: retry,
                messages: [encodeReplayMessage(user)],
              },
            })
            expect(
              fresh.getSnapshot().context.conversation?.exchanges.at(-1)
                ?.request
            ).toMatchObject(user)
            expect(projectFilesMocks.collect).not.toHaveBeenCalled()
            reopened.resumeInterruptedTurn()
            files.resolve([])
            await vi.waitFor(() =>
              expect(socket.sentPayloads).toContain(
                JSON.stringify({ type: 'system', command: 'continue' })
              )
            )
            expect(projectFilesMocks.collect).toHaveBeenCalledOnce()
            return
          }
          if (resume.startsWith('paged cancel then')) {
            projects.openProject(opening.project.peek(), { reuse: true })
            const view = new AbortController()
            onTestFinished(() => view.abort())
            expect(await attach(view)).toBe(controller)
            controller.cancel()
            expect(controller.isResumingInterruptedTurn.peek()).toBe(false)
            let id = request_id
            if (resume.endsWith('Reconnect')) {
              socket.closeWithCode(1006)
              controller.reconnect()
              socket = await connect(true)
              await vi.waitUntil(() => actor.getSnapshot().context.conversation)
              const retry = actor.getSnapshot().context.replayPageRequestId
              assert.isDefined(retry)
              id = retry
            }
            controller.resumeInterruptedTurn()
            files.resolve([])
            await flushPromises()
            const command = JSON.stringify({
              type: 'system',
              command: 'continue',
            })
            expect(projectFilesMocks.collect).not.toHaveBeenCalled()
            expect(socket.sentPayloads).not.toContain(command)
            socket.receive({
              replay_page: {
                conversation_id: 'bracket',
                request_id: id,
                messages: [encodeReplayMessage(user)],
              },
            })
            await flushPromises()
            expect(projectFilesMocks.collect).not.toHaveBeenCalled()
            expect(controller.isResumingInterruptedTurn.peek()).toBe(false)
            controller.resumeInterruptedTurn()
            await vi.waitFor(() =>
              expect(socket.sentPayloads).toContain(command)
            )
            expect(projectFilesMocks.collect).toHaveBeenCalledOnce()
            return
          }
          if (
            resume.startsWith('paged delta') &&
            resume !== 'paged delta match'
          ) {
            projects.openProject(opening.project.peek(), { reuse: true })
            const view = new AbortController()
            onTestFinished(() => view.abort())
            expect(await attach(view)).toBe(controller)
            controller.sendOrQueue('Check the corners', undefined, [])
            send.mockClear()
            if (resume !== 'paged delta failure')
              actor.send({
                type: ZookeeperManagerTransitions.ReplayPageTimeout,
                requestId: request_id,
              })
            else
              socket.receive({
                replay_page_error: {
                  request_id,
                  code: 'load_failed',
                  detail: 'History unavailable',
                },
              })
            await flushPromises()
            expect(
              actor
                .getSnapshot()
                .matches(ZookeeperManagerStates.WaitForContinueCheck)
            ).toBe(true)
            expect(send).not.toHaveBeenCalledWith(
              expect.objectContaining({
                type: ZookeeperManagerStates.ContinueCheck,
              })
            )
            expect(controller.queue.peek()).toHaveLength(1)
            expect(controller.isResumingInterruptedTurn.peek()).toBe(false)
            expect(projectFilesMocks.collect).not.toHaveBeenCalled()
            if (resume === 'paged delta failure') {
              actor.send({ type: ZookeeperManagerTransitions.ReplayPageFetch })
            } else {
              if (resume === 'paged delta Resume')
                controller.resumeInterruptedTurn()
              else {
                actor.send({ type: ZookeeperManagerTransitions.AbruptClose })
                controller.reconnect()
              }
              socket = await connect(true)
            }
            const retry = await nextRequest()
            expect(retry).not.toBe(request_id)
            expect(controller.queue.peek()).toHaveLength(1)
            const changed = resume === 'paged delta changed'
            socket.receive({
              replay_page: {
                request_id: retry,
                conversation_id: 'bracket',
                messages: [encodeReplayMessage(changed ? newPrompt : user)],
              },
            })
            files.resolve([])
            await vi.waitUntil(
              () => !controller.isResumingInterruptedTurn.peek()
            )
            const command = JSON.stringify({
              type: 'system',
              command: 'continue',
            })
            expect(socket.sentPayloads.includes(command)).toBe(!changed)
            expect(projectFilesMocks.collect).toHaveBeenCalledTimes(
              changed ? 0 : 1
            )
            expect(controller.queue.peek()).toHaveLength(1)
            return
          }
          if (resume === 'paged cancel') controller.cancel()
          if (resume === 'paged failure') {
            socket.receive({
              replay_page_error: {
                request_id,
                code: 'load_failed',
                detail: 'History unavailable',
              },
            })
          } else {
            if (resume === 'paged new prompt') {
              socket.receive(newPrompt)
              expect(controller.hasPendingWork.peek()).toBe(true)
              expect(projectFilesMocks.collect).not.toHaveBeenCalled()
            }
            if (resume === 'paged completion' || resume === 'paged new prompt')
              socket.receive({ end_of_stream: { whole_response: 'Finished.' } })
            socket.receive({
              replay_page: {
                conversation_id: 'bracket',
                request_id,
                messages: [
                  resume === 'paged repeated cursor'
                    ? progress
                    : encodeReplayMessage(
                        resume === 'paged different replay' ? newPrompt : user
                      ),
                ],
                next_cursor:
                  resume === 'paged new prompt' ? undefined : 'older',
              },
            })
            if (resume === 'paged new prompt') {
              expect(controller.isResumingInterruptedTurn.peek()).toBe(false)
              expect(
                actor.getSnapshot().context.conversation?.exchanges.at(-1)
                  ?.request
              ).toMatchObject(newPrompt)
            }
          }
          if (resume.endsWith('echo'))
            expect(
              actor.getSnapshot().context.conversation?.exchanges
            ).toHaveLength(1)
          else if (!resume.endsWith('match') && resume !== 'paged reconnect') {
            await vi.waitFor(() => expect(dispose).toHaveBeenCalledOnce())
            expect(projectFilesMocks.collect).not.toHaveBeenCalled()
            return
          }
        }
        if (resume.endsWith('replay')) {
          files.resolve([])
          await vi.waitUntil(
            () =>
              dispose.mock.calls.length ||
              projectFilesMocks.collect.mock.calls.length
          )
          expect(projectFilesMocks.collect).not.toHaveBeenCalled()
          if (resume === 'completion before replay') {
            expect(socket.sentPayloads).not.toContain(
              JSON.stringify({ type: 'system', command: 'continue' })
            )
            expect(
              actor.getSnapshot().context.conversation?.exchanges
            ).toMatchObject([
              { request: user, deltasAggregated: 'Already finished.' },
            ])
          }
          expect(dispose).toHaveBeenCalledOnce()
          return
        }
      }
      await vi.waitFor(() =>
        expect(projectFilesMocks.collect).toHaveBeenCalledOnce()
      )
      expect(projectFilesMocks.collect).toHaveBeenCalledWith(
        expect.objectContaining({
          selectedFilePath: main,
          selectedFileContents: expected,
        })
      )
      const returning = new AbortController()
      const encoding = resume.endsWith('while encoding')
      const bytes = Promise.withResolvers<ArrayBuffer>()
      if (encoding) {
        const data = new Blob([expected])
        const read = vi
          .spyOn(data, 'arrayBuffer')
          .mockReturnValue(bytes.promise)
        files.resolve([{ type: 'other', relPath: file.name, data }])
        await vi.waitFor(() => expect(read).toHaveBeenCalledOnce())
      }
      if (resume.startsWith('write ')) {
        const processor = workerMocks.processors.at(-1)
        assert.isDefined(processor)
        processor.awaitingEditHistory = resume.includes('history')
        processor.hasPendingRequests = !processor.awaitingEditHistory
        socket.receive({ reasoning: { type: 'text', content: 'Writing' } })
        const finishWrite = () => {
          base.readFile.mockResolvedValue(new TextEncoder().encode('width = 6'))
          processor.hasPendingRequests = false
          processor.awaitingEditHistory = false
          processor.onQueueIdle()
        }
        const pending = resume.startsWith('write pending')
        if (!pending) finishWrite()
        projectFilesMocks.collect.mockResolvedValue([])
        files.resolve([])
        bytes.resolve(new TextEncoder().encode(expected).buffer)
        const command = JSON.stringify({ type: 'system', command: 'continue' })
        if (pending) {
          await vi.waitUntil(
            () =>
              actor
                .getSnapshot()
                .matches(ZookeeperManagerStates.WaitForContinueCheck) ||
              socket.sentPayloads.includes(command)
          )
          await flushPromises()
          expect(socket.sentPayloads).not.toContain(command)
          expect(controller.hasPendingWork.peek()).toBe(true)
          finishWrite()
        }
        await vi.waitFor(() => expect(socket.sentPayloads).toContain(command))
        expect(projectFilesMocks.collect).toHaveBeenLastCalledWith(
          expect.objectContaining({
            selectedFilePath: main,
            selectedFileContents: 'width = 6',
          })
        )
        expect(
          socket.sentPayloads.filter((entry) => entry === command)
        ).toHaveLength(1)
        return
      }
      if (resume.startsWith('finish') || resume.startsWith('error')) {
        projects.openProject(opening.project.peek(), { reuse: true })
        expect(await attach(returning)).toBe(controller)
        controller.sendOrQueue('Check the corners', undefined, [])
        socket.receive(
          resume.startsWith('error')
            ? { error: { detail: 'Interrupted' } }
            : { end_of_stream: { whole_response: 'Finished.' } }
        )
        files.resolve([])
        bytes.resolve(new ArrayBuffer(1))
        await vi.waitFor(() =>
          expect(send).toHaveBeenCalledWith(
            expect.objectContaining({
              type: ZookeeperManagerTransitions.MessageSend,
              prompt: 'Check the corners',
            })
          )
        )
        expect(socket.sentPayloads).not.toContain(
          JSON.stringify({ type: 'system', command: 'continue' })
        )
        await vi.waitUntil(() => actor.getSnapshot().context.awaitingResponse)
        expect(controller.queue.peek()).toHaveLength(0)
        expect(controller.isResumingInterruptedTurn.peek()).toBe(false)
        return
      }
      if (resume.startsWith('second tab new prompt')) {
        const away = resume.endsWith('while away')
        if (!away) {
          projects.openProject(opening.project.peek(), { reuse: true })
          expect(await attach(returning, true)).toBe(controller)
        }
        const missing = resume.endsWith('missing file')
        const incoming = {
          ...newPrompt,
          active_file: missing ? 'missing.kcl' : other.name,
        }
        socket.receive(incoming)
        files.resolve([])
        bytes.resolve(new ArrayBuffer(1))
        await vi.waitUntil(() =>
          actor.getSnapshot().matches(ZookeeperManagerStates.Ready)
        )
        if (encoding)
          socket.receive({
            activity: {
              kind: 'tool',
              name: 'inspect',
              call_id: 'live',
              status: 'completed',
              ok: true,
            },
          })
        socket.closeWithCode(1006)
        controller.reconnect()
        socket = await connect(true, incoming)
        if (missing) {
          await vi.waitUntil(() =>
            actor
              .getSnapshot()
              .matches(ZookeeperManagerStates.WaitForContinueCheck)
          )
          expect(controller.isResumingInterruptedTurn.peek()).toBe(false)
          expect(projectFilesMocks.collect).toHaveBeenCalledOnce()
          return
        }
        await vi.waitFor(() =>
          expect(projectFilesMocks.collect).toHaveBeenLastCalledWith(
            expect.objectContaining({
              selectedFilePath: other.path,
              selectedFileContents: away ? 'width = 2' : 'width = 99',
            })
          )
        )
        await vi.waitFor(() =>
          expect(socket.sentPayloads).toContain(
            JSON.stringify({ type: 'system', command: 'continue' })
          )
        )
        return
      }
      if (resume.startsWith('echo')) {
        socket.receive(user)
        expect(controller.isResumingInterruptedTurn.peek()).toBe(true)
        expect(
          actor.getSnapshot().context.conversation?.exchanges
        ).toHaveLength(1)
      }
      if (resume.startsWith('other prompt')) {
        socket.receive(newPrompt)
        files.resolve([])
        bytes.resolve(new ArrayBuffer(1))
        await vi.waitUntil(() =>
          actor.getSnapshot().matches(ZookeeperManagerStates.Ready)
        )
        expect(socket.sentPayloads).not.toContain(
          JSON.stringify({ type: 'system', command: 'continue' })
        )
        expect(
          actor.getSnapshot().context.conversation?.exchanges.at(-1)?.request
        ).toMatchObject(newPrompt)
        expect(controller.isResumingInterruptedTurn.peek()).toBe(false)
        socket.receive({ end_of_stream: { whole_response: 'Finished.' } })
        await vi.waitFor(() => expect(dispose).toHaveBeenCalledOnce())
        return
      }
      if (
        resume.startsWith('disconnect') ||
        resume === 'superseded during collection' ||
        resume === 'too large during collection'
      ) {
        const code = resume.startsWith('superseded')
          ? ZOOKEEPER_RESUME_SUPERSEDED_CLOSE_CODE
          : resume.startsWith('too large')
            ? 1009
            : 1006
        const interrupted = socket
        if (resume === 'disconnect closing while encoding') {
          interrupted.readyState = WebSocket.CLOSING
          bytes.resolve(new TextEncoder().encode(expected).buffer)
          await new Promise((resolve) => setTimeout(resolve, 0))
          expect(interrupted.sentPayloads).not.toContain(
            JSON.stringify({ type: 'system', command: 'continue' })
          )
          expect(actor.getSnapshot().context.awaitingResponse).toBe(false)
          expect(controller.isResumingInterruptedTurn.peek()).toBe(true)
        }
        interrupted.closeWithCode(code)
        await flushPromises()
        if (code !== 1006) {
          files.resolve([])
          await vi.waitFor(() => expect(dispose).toHaveBeenCalledOnce())
          expect(controller.hasPendingWork.peek()).toBe(false)
          return
        }
        expect(controller.hasPendingWork.peek()).toBe(true)
        expect(dispose).not.toHaveBeenCalled()
        controller.reconnect()
        socket = await connect(true)
        await vi.waitFor(() =>
          expect(projectFilesMocks.collect).toHaveBeenCalledTimes(2)
        )
        expect(interrupted.sentPayloads).not.toContain(
          JSON.stringify({ type: 'system', command: 'continue' })
        )
      }
      const changeFile =
        resume.startsWith('rename') || resume.endsWith('after rename')
      const leaveAgain = resume === 'edit and leave again'
      const edit = resume.startsWith('edit')
      const reattach =
        edit || changeFile || secondTab || resume === 'steer while encoding'
      if (reattach) {
        projects.openProject(opening.project.peek(), { reuse: true })
        expect(await attach(returning, secondTab)).toBe(controller)
        if (resume === 'steer while encoding') {
          expect(controller.sendOrQueue('Change width', undefined, [])).toBe(
            true
          )
          const queued = controller.queue.peek()[0]
          controller.steer(queued.id)
          expect(controller.isResumingInterruptedTurn.peek()).toBe(true)
          expect(controller.queue.peek()).toEqual([queued])
          controller.removeQueued(queued.id)
        }
        if (changeFile) {
          const path = projectPath + '/mount.kcl'
          projects.applyFileMutation(opening, {
            type: 'renamed',
            source: file.path,
            destination: path,
          })
          file = { name: 'mount.kcl', path, children: null }
          editor.src.value = path
        } else if (edit) {
          editor.dispatch({
            changes: {
              from: 0,
              to: editor.contents.peek().length,
              insert: 'width = 8',
            },
          })
          if (leaveAgain) {
            base.readFile.mockResolvedValue(
              new TextEncoder().encode(editor.contents.peek())
            )
            returning.abort()
            projects.suspend()
          }
        }
      }
      if (encoding) {
        projectFilesMocks.collect.mockImplementation(
          async ({
            selectedFileContents,
          }: {
            selectedFileContents: string
          }) => [
            {
              type: 'other',
              relPath: file.name,
              data: new Blob([selectedFileContents]),
            },
          ]
        )
        bytes.resolve(new TextEncoder().encode(expected).buffer)
      } else files.resolve([])
      await vi.waitUntil(
        () =>
          dispose.mock.calls.length ||
          actor.getSnapshot().context.awaitingResponse
      )
      expect(dispose).not.toHaveBeenCalled()
      if (encoding) {
        const sent: unknown = socket.sentPayloads.at(-1)
        assert.instanceOf(sent, Uint8Array)
        expect(decode(sent)).toMatchObject({
          active_file: file.name,
          current_files: {
            [file.name]: Array.from(
              new TextEncoder().encode(editor.contents.peek())
            ),
          },
        })
        expect(
          socket.sentPayloads.filter(
            (entry) =>
              entry === JSON.stringify({ type: 'system', command: 'continue' })
          )
        ).toHaveLength(1)
      }
      if (edit || changeFile || secondTab) {
        expect(projectFilesMocks.collect).toHaveBeenLastCalledWith(
          expect.objectContaining({
            selectedFilePath: file.path,
            selectedFileContents: editor.contents.peek(),
          })
        )
      }
      expect(send).toHaveBeenCalledWith(
        expect.objectContaining({
          type: ZookeeperManagerStates.ContinueCheck,
          activeFile: changeFile ? 'mount.kcl' : nextFile,
        })
      )
      expect(socket.sentPayloads).toContain(
        JSON.stringify({ type: 'system', command: 'continue' })
      )
      expect(controller.hasPendingWork.peek()).toBe(true)
      socket.receive({ end_of_stream: { whole_response: 'Finished.' } })
      if (reattach && !leaveAgain) {
        await vi.waitFor(() =>
          expect(controller.hasPendingWork.peek()).toBe(false)
        )
        // Selecting another chat can reuse the connection without detaching.
        expect(connections.originTabId(opening, 'bracket')).toBe(
          'independent-tab:part'
        )
        returning.abort()
      }
      await vi.waitFor(() => expect(dispose).toHaveBeenCalledOnce())
      expect(connections.forPath(projectPath)).toBeUndefined()
      expect(ownsOpening()).toBe(false)
      expect(connections.originTabId(opening, 'bracket')).toBe(
        'independent-tab:part'
      )
      expect(connections.originTabId(opening, 'other')).toBeUndefined()
      expect(connections.originTabId({}, 'bracket')).toBeUndefined()
    }
  )

  it('automatically resumes an active turn after an unexpected disconnect', async () => {
    const collectedFiles = Promise.withResolvers<[]>()
    projectFilesMocks.collect.mockReturnValueOnce(collectedFiles.promise)
    const { actor, controller } = createHarness()

    actor.emit('ready', {
      awaitingResponse: true,
      conversation: interruptedConversation,
    })
    actor.emit('await', {
      abruptlyClosed: true,
      conversation: interruptedConversation,
    })
    actor.emit('wait-for-continue-check', {
      conversation: interruptedConversation,
    })
    actor.emit('wait-for-continue-check', {
      conversation: interruptedConversation,
    })

    expect(projectFilesMocks.collect).toHaveBeenCalledOnce()
    expect(controller.isResumingInterruptedTurn.value).toBe(true)

    collectedFiles.resolve([])
    await flushPromises()

    expect(sentEvents(actor, ZookeeperManagerStates.ContinueCheck)).toEqual([
      expect.objectContaining({
        projectName: 'bracket',
        projectFiles: [],
      }),
    ])

    actor.emit('wait-for-continue-check', {
      conversation: interruptedConversation,
    })
    expect(projectFilesMocks.collect).toHaveBeenCalledOnce()

    actor.emit('ready', {
      awaitingResponse: true,
      conversation: interruptedConversation,
    })
    actor.emit('await', {
      abruptlyClosed: true,
      conversation: interruptedConversation,
    })
    actor.emit('wait-for-continue-check', {
      conversation: interruptedConversation,
    })
    expect(projectFilesMocks.collect).toHaveBeenCalledOnce()
  })

  it.for([
    {
      ok: true,
      closeCode: ZOOKEEPER_RESUME_SUPERSEDED_CLOSE_CODE,
      attempts: 0,
    },
    { ok: true, closeCode: 1009, attempts: 0 },
    { ok: true, closeCode: 1006, attempts: 5 },
    { ok: false, closeCode: 1006, attempts: 1 },
    { ok: false, closeCode: 1006, attempts: 2 },
    {
      ok: true,
      closeCode: ZOOKEEPER_RESUME_SUPERSEDED_CLOSE_CODE,
      attempts: 1,
    },
    { ok: true, closeCode: 1009, attempts: 1 },
  ])(
    'bounds automatic resumes at $attempts (last ok=$ok, close=$closeCode)',
    async ({ ok, closeCode, attempts }, { onTestFinished }) => {
      vi.stubGlobal('WebSocket', ControllableSetupWebSocket)
      const actor = createActor(zookeeperManagerMachine, {
        input: { apiToken: 'test' },
      }).start()
      onTestFinished(() => {
        actor.stop()
        vi.unstubAllGlobals()
        ControllableSetupWebSocket.instances.length = 0
      })
      managerMocks.create.mockReturnValueOnce(actor)
      const { controller } = createHarness()
      const user = {
        type: 'user',
        content: 'finish the bracket',
        correlation_id: 'original',
      }
      const toolResult = (callId: string, succeeded: boolean) => ({
        activity: {
          kind: 'tool',
          name: 'inspect',
          call_id: callId,
          status: 'completed',
          ok: succeeded,
        },
      })
      const connect = async (replay = false) => {
        const socket = await vi.waitUntil(() =>
          ControllableSetupWebSocket.instances.shift()
        )
        socket.open()
        await vi.waitUntil(() =>
          socket.sentPayloads.includes(JSON.stringify({ type: 'list_modes' }))
        )
        if (replay) {
          const messages = [user, toolResult('old', true)].map(
            encodeReplayMessage
          )
          socket.receive({ replay: { messages } })
        }
        socket.receive({ conversation_id: { conversation_id: 'bracket' } })
        return socket
      }
      let socket = await connect()
      await vi.waitUntil(() =>
        actor.getSnapshot().matches(ZookeeperManagerStates.Ready)
      )
      socket.receive(user)
      socket.receive(toolResult('old', true))
      const command = JSON.stringify({ type: 'system', command: 'continue' })
      for (let i = 0; i < attempts; i++) {
        socket.closeWithCode(1006)
        controller.reconnect()
        socket = await connect(true)
        await vi.waitFor(() => expect(socket.sentPayloads).toContain(command))
        socket.receive(toolResult(`live-${i}`, i < attempts - 1 || ok))
        socket.receive({ reasoning: { type: 'text', content: 'Working' } })
      }
      socket.closeWithCode(closeCode)
      controller.reconnect()
      socket = await connect(true)
      await vi.waitUntil(() =>
        actor.getSnapshot().matches(ZookeeperManagerStates.WaitForContinueCheck)
      )
      expect(projectFilesMocks.collect).toHaveBeenCalledTimes(attempts)
      expect(socket.sentPayloads).not.toContain(command)
      controller.resumeInterruptedTurn()
      await vi.waitFor(() => expect(socket.sentPayloads).toContain(command))
      socket.close()
    }
  )

  it.each([false, true])(
    'keeps billing recovery manual after an active turn (prior network drop: %s)',
    async (priorNetworkDrop) => {
      const { actor, controller } = createHarness()

      actor.emit('ready', {
        awaitingResponse: true,
        conversation: interruptedConversation,
      })
      if (priorNetworkDrop) {
        actor.emit('await', {
          abruptlyClosed: true,
          conversation: interruptedConversation,
        })
      }
      actor.emit('await', {
        abruptlyClosed: true,
        setupFailed: true,
        accessDeniedCode: 'missing_payment_method',
        conversation: interruptedConversation,
      })
      actor.emit('wait-for-continue-check', {
        conversation: interruptedConversation,
      })
      await flushPromises()

      expect(projectFilesMocks.collect).not.toHaveBeenCalled()
      expect(controller.isResumingInterruptedTurn.value).toBe(false)
      expect(
        sentEvents(actor, ZookeeperManagerStates.ContinueCheck)
      ).toHaveLength(0)

      controller.resumeInterruptedTurn()
      await flushPromises()

      expect(projectFilesMocks.collect).toHaveBeenCalledOnce()
      expect(
        sentEvents(actor, ZookeeperManagerStates.ContinueCheck)
      ).toHaveLength(1)
    }
  )

  it.each(['local', 'cloud'] as const)(
    'does not resume when reconnecting shows the %s turn already finished',
    (storage) => {
      const cloudProjectId = storage === 'cloud' ? 'remote-project' : undefined
      const { actor } = createHarness({ cloudProjectId })
      const completedConversation = {
        exchanges: [
          {
            request: { type: 'user', content: 'finish the bracket' },
            responses: [{ end_of_stream: { whole_response: 'Done.' } }],
            deltasAggregated: '',
          },
        ],
      } as SnapshotContext['conversation']

      actor.emit('ready', {
        awaitingResponse: true,
        conversation: interruptedConversation,
      })
      actor.emit('await', {
        abruptlyClosed: true,
        conversation: interruptedConversation,
      })
      actor.emit('wait-for-continue-check', {
        conversation: completedConversation,
      })

      expect(projectFilesMocks.collect).not.toHaveBeenCalled()
      expect(sentEvents(actor, ZookeeperManagerStates.ContinueCheck)).toEqual([
        {
          type: ZookeeperManagerStates.ContinueCheck,
          projectName: 'bracket',
          projectId: cloudProjectId
            ? `cloud:${cloudProjectId}`
            : `local:${projectId}`,
          projectFiles: [],
        },
      ])
    }
  )

  it('does not resume a turn the user stopped before disconnecting', () => {
    const { actor, controller } = createHarness()

    actor.emit('ready', {
      awaitingResponse: true,
      conversation: interruptedConversation,
    })
    controller.cancel()
    actor.emit('await', {
      abruptlyClosed: true,
      conversation: interruptedConversation,
    })
    actor.emit('wait-for-continue-check', {
      conversation: interruptedConversation,
    })

    expect(projectFilesMocks.collect).not.toHaveBeenCalled()
  })

  it('does not resume a turn the user stopped while disconnected', () => {
    const { actor, controller } = createHarness()

    actor.emit('ready', {
      awaitingResponse: true,
      conversation: interruptedConversation,
    })
    actor.emit('await', {
      abruptlyClosed: true,
      conversation: interruptedConversation,
    })
    controller.cancel()
    actor.emit('wait-for-continue-check', {
      conversation: interruptedConversation,
    })

    expect(projectFilesMocks.collect).not.toHaveBeenCalled()
    expect(
      sentEvents(actor, ZookeeperManagerStates.ContinueCheck)
    ).toHaveLength(0)
  })

  it('drops an automatic resume when the user stops during file collection', async () => {
    const collectedFiles = Promise.withResolvers<[]>()
    projectFilesMocks.collect.mockReturnValueOnce(collectedFiles.promise)
    const { actor, controller } = createHarness()

    actor.emit('ready', {
      awaitingResponse: true,
      conversation: interruptedConversation,
    })
    actor.emit('await', {
      abruptlyClosed: true,
      conversation: interruptedConversation,
    })
    actor.emit('wait-for-continue-check', {
      conversation: interruptedConversation,
    })
    expect(projectFilesMocks.collect).toHaveBeenCalledOnce()

    controller.cancel()
    collectedFiles.resolve([])
    await flushPromises()

    expect(
      sentEvents(actor, ZookeeperManagerStates.ContinueCheck)
    ).toHaveLength(0)
  })

  it('waits for pending file writes before automatically resuming', async () => {
    const { actor } = createHarness()
    const processor = workerMocks.processors.at(-1)
    if (!processor) {
      throw new Error('Missing file request processor')
    }
    processor.hasPendingRequests = true

    actor.emit('ready', {
      awaitingResponse: true,
      conversation: interruptedConversation,
    })
    actor.emit('await', {
      abruptlyClosed: true,
      conversation: interruptedConversation,
    })
    actor.emit('wait-for-continue-check', {
      conversation: interruptedConversation,
    })

    expect(projectFilesMocks.collect).not.toHaveBeenCalled()

    processor.hasPendingRequests = false
    processor.onQueueIdle()
    await flushPromises()

    expect(projectFilesMocks.collect).toHaveBeenCalledOnce()
    expect(
      sentEvents(actor, ZookeeperManagerStates.ContinueCheck)
    ).toHaveLength(1)
  })

  it('invalidates a pending resume after leaving the continue state', async () => {
    const collectedFiles = Promise.withResolvers<[]>()
    projectFilesMocks.collect.mockReturnValueOnce(collectedFiles.promise)
    const { actor, controller } = createHarness()
    actor.emit('wait-for-continue-check', {
      conversation: interruptedConversation,
    })
    controller.resumeInterruptedTurn()
    expect(controller.isResumingInterruptedTurn.value).toBe(true)

    actor.emit('ready', { conversation: interruptedConversation })
    actor.emit('wait-for-continue-check', {
      conversation: interruptedConversation,
    })
    collectedFiles.resolve([])
    await flushPromises()

    expect(controller.isResumingInterruptedTurn.value).toBe(false)
    expect(
      sentEvents(actor, ZookeeperManagerStates.ContinueCheck)
    ).toHaveLength(0)

    controller.resumeInterruptedTurn()
    await flushPromises()

    expect(
      sentEvents(actor, ZookeeperManagerStates.ContinueCheck)
    ).toHaveLength(1)
  })

  it('retries a failed conversation save', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const failedSave = Promise.withResolvers<undefined>()
    const { actor, conversationStore } = createHarness()
    vi.mocked(conversationStore.saveProjectConversationId)
      .mockReturnValueOnce(failedSave.promise)
      .mockResolvedValue(undefined)

    actor.emit('other', { conversationId: 'conversation-id' })
    failedSave.reject(new Error('save failed'))
    await flushPromises()
    actor.emit('other', { conversationId: 'conversation-id' })

    expect(conversationStore.saveProjectConversationId).toHaveBeenCalledTimes(2)
    consoleError.mockRestore()
  })

  it('drains pending conversation persistence on dispose', async () => {
    const save = Promise.withResolvers<undefined>()
    const { actor, controller, conversationStore } = createHarness()
    vi.mocked(conversationStore.saveProjectConversationId).mockReturnValueOnce(
      save.promise
    )

    actor.emit('other', { conversationId: 'conversation-id' })
    const disposal = controller.dispose()
    let disposed = false
    void disposal.then(() => {
      disposed = true
    })

    await flushPromises()
    expect(disposed).toBe(false)

    save.resolve(undefined)
    await disposal
    expect(disposed).toBe(true)
  })

  it('cancels subscriptions, workers, reconnects, and active billing on dispose', async () => {
    vi.useFakeTimers()
    const { actor, billingSend, controller, conversationStore } =
      createHarness()
    actor.emit('other', {
      abruptlyClosed: true,
      awaitingResponse: true,
      conversationId: 'active-conversation',
    })
    const lookupCount = vi.mocked(conversationStore.readHistory).mock.calls
      .length
    actor.send.mockClear()
    billingSend.mockClear()

    const disposal = controller.dispose()
    online = false
    window.dispatchEvent(new Event('offline'))
    vi.advanceTimersByTime(3000)
    actor.emit('other', { awaitingResponse: false })
    controller.updateAuthToken('ignored-after-dispose')
    await disposal

    expect(actor.listenerCount).toBe(0)
    expect(managerMocks.stop).toHaveBeenCalledOnce()
    expect(managerMocks.stop).toHaveBeenCalledWith(actor)
    expect(workerMocks.histories[0].dispose).toHaveBeenCalledOnce()
    expect(workerMocks.processors[0].dispose).toHaveBeenCalledOnce()
    expect(actor.send).not.toHaveBeenCalled()
    expect(conversationStore.readHistory).toHaveBeenCalledTimes(lookupCount)
    expect(billingSend.mock.calls.map(([event]) => event)).toEqual([
      { type: BillingTransition.UsageEnded },
      { type: BillingTransition.Update, apiToken: 'initial-token' },
    ])
    expect(zookeeperPromptRunningSignal.value).toBe(false)
  })
})
