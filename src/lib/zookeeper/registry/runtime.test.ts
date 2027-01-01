import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import { EditorState } from '@codemirror/state'
import { selectionEntry } from '@src/lib/navigation/selection'
import {
  recentChatsArea,
  recentChatsService,
} from '@src/lib/zookeeper/registry/recentChats'
import {
  homeComposerHandoff,
  homeComposerPrompts,
} from '@src/lib/zookeeper/registry/composer'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { firstPromptKey } from '@src/lib/zookeeper/composerDrafts'
import {
  composerDrafts,
  composerDraftService,
} from '@src/lib/zookeeper/registry/drafts'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import {
  workspaceVisibility,
  workspaceVisibilityService,
} from '@src/lib/workspaces/registry/visibility'
import { createArrangement } from '@src/lib/workspaces/layout'
import { area } from '@src/lib/workspaces/presets'
import { createWorkspaceTabs } from '@src/lib/workspaces/tabs'
import { newProjectDestination } from '@src/lib/zookeeper/registry/chatNavigation'
import {
  projectSessionService as shellSession,
  type ProjectSessionService as ShellSession,
} from '@src/lib/projectSession/next/contract'

import { signal } from '@preact/signals-core'
import type { KclManager } from '@src/lang/KclManager'
import type { BillingRegistryService } from '@src/lib/billing'
import { billingService } from '@src/lib/billing/registry/contract'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import type { FileEntry, Project } from '@src/lib/project'
import {
  CLOUD_PROJECT_LIBRARY_TYPE,
  DEFAULT_PROJECT_LIBRARY_ID,
  DIRECTORY_PROJECT_LIBRARY_TYPE,
  PERSONAL_CLOUD_PROJECT_LIBRARY_ID,
  type ProjectLibrarySetting,
} from '@src/lib/projectLibraries'
import type { ZDSProject } from '@src/lib/projectSession'
import type { ProjectOperationsService } from '@src/lib/projectSession/projectOperations'
import type { ZookeeperProjectDrawer } from '@src/lib/zookeeper/components/ZookeeperProjectDrawer'
import {
  ZOOKEEPER_PROJECT_DRAWER,
  zookeeperHomeService,
  zookeeperQuickPromptService,
  projectConnectionsService,
} from '@src/lib/zookeeper/registry/contract'
import { ControllableSetupWebSocket } from '@src/lib/zookeeper/testUtils'
import type {
  ZookeeperSessionController,
  ZookeeperSessionControllerDependencies,
  LegacyZookeeperSessionControllerDependencies,
} from '@src/lib/zookeeper/registry/controller'
import {
  createZookeeperRuntime,
  zookeeperRuntimeRegistryItem,
} from '@src/lib/zookeeper/registry/runtime'
import {
  type AuthRegistryService,
  authService,
} from '@src/lib/auth/registry/contract'
import {
  fileOperationsService,
  projectOperationsService,
} from '@src/registry/contracts/fileOperations'
import {
  type HomeProjectEntry,
  type HomeProjectEntryContribution,
  type HomeProjectOpenResult,
  type HomeProjectActionsService,
  homeProjectActionsService,
  homeProjectEntriesFacet,
} from '@src/registry/contracts/homeProjects'
import {
  type ProjectSessionService,
  projectSession,
} from '@src/registry/contracts/projectSession'
import {
  type SettingsRegistryService,
  settingsService,
} from '@src/registry/contracts/settings'
import {
  type EngineSceneViewExtensionProps,
  engineSceneViewExtensionsFacet,
} from '@src/registry/contracts/engineScene'
import { layoutPaneToolbarsFacet } from '@src/registry/contracts/layout'
import { routerService } from '@src/lib/navigation/registry/contract'
import { createNavigationService } from '@src/lib/navigation/registry/service'
import { testNavigation } from '@src/test-setup/navigation'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { createElement, type ComponentProps } from 'react'
import type { NavigationOptions, Destination } from '@src/lib/navigation/entry'
import { contribute, provide, Registry } from 'plankton'
import { describe, expect, it, vi } from 'vitest'

const projectId = '24d8709c-8d07-4855-9357-f20d7d35a499'
const otherProjectId = 'cba9f0c5-5552-4b50-af44-0fa6fb548a3b'

function createProject(
  path: string,
  ready = true,
  providedKclManager?: KclManager,
  id = projectId
) {
  const filePath = `${path}/main.kcl`
  const editorPath = signal(filePath)
  const kclManager =
    providedKclManager ??
    ({
      get path() {
        return editorPath.value
      },
      set path(nextPath: string) {
        editorPath.value = nextPath
      },
    } as KclManager)
  const executingEditor = signal<KclManager | undefined>(
    ready ? kclManager : undefined
  )
  const executingFileEntry = signal<FileEntry | undefined>(
    ready ? ({ path: filePath } as FileEntry) : undefined
  )
  const project = {
    executingEditor,
    executingFileEntry,
    projectIORefSignal: signal({ path, projectId: id } as Project),
  } as ZDSProject

  return { executingEditor, executingFileEntry, kclManager, project }
}

function createServices({
  apiToken = 'token',
  librarySettings = [],
  projectPath = '/project',
}: {
  apiToken?: string
  librarySettings?: ProjectLibrarySetting[]
  projectPath?: string
} = {}) {
  const token = signal(apiToken)
  const isLoggedIn = signal(true)
  const readOnly = signal(false)
  const projectFixture = createProject(projectPath)
  const currentProject = signal<ZDSProject | undefined>(projectFixture.project)
  const projectSession = {
    project: currentProject,
    storageFor: () => ({ readOnly }),
  } as unknown as ProjectSessionService
  let settingsProjectPath = projectPath
  const currentSettings = signal({
    app: { libraries: { current: librarySettings } },
    meta: { id: { current: projectId } },
  } as SettingsRegistryService['current']['value'])
  const settings = {
    actor: {
      getSnapshot: () => ({
        context: {
          currentProject: { path: settingsProjectPath },
        },
      }),
    },
    current: currentSettings,
  } as unknown as SettingsRegistryService

  return {
    currentProject,
    projectFixture,
    readOnly,
    services: {
      auth: signal({
        isLoggedIn,
        token,
        user: signal(undefined),
      } as AuthRegistryService),
      billing: signal({} as BillingRegistryService),
      fileOperations: signal(testFileOperations),
      projectSession: signal(projectSession),
      settings: signal(settings),
      projectOperations: signal({} as ProjectOperationsService),
    },
    isLoggedIn,
    setSettingsProject: (path: string, id: string) => {
      settingsProjectPath = path
      currentSettings.value = {
        ...currentSettings.value,
        meta: {
          ...currentSettings.value.meta,
          id: { ...currentSettings.value.meta.id, current: id },
        },
      } as SettingsRegistryService['current']['value']
    },
    token,
  }
}

function createController(
  projectPath: string,
  disposal: Promise<void> = Promise.resolve()
) {
  const dispose = vi.fn(() => disposal)
  const updateAuthToken = vi.fn()
  const rebindEditor = vi.fn(async () => undefined)
  const hasPendingWork = signal(false)
  const controller = {
    hasPendingWork,
    queue: signal([]),
    currentConversationId: signal(undefined),
    conversationIds: signal([]),
    dispose,
    projectPath,
    rebindEditor,
    updateAuthToken,
  } as unknown as ZookeeperSessionController

  return { controller, dispose, rebindEditor, updateAuthToken, hasPendingWork }
}

function createControllerLoader(
  getDisposal: (index: number) => Promise<void> = () => Promise.resolve()
) {
  const controllers: ReturnType<typeof createController>[] = []
  const createZookeeperSessionController = vi.fn(
    (deps: LegacyZookeeperSessionControllerDependencies) => {
      const controller = createController(
        deps.projectReference.path,
        getDisposal(controllers.length)
      )
      controllers.push(controller)
      return controller.controller
    }
  )
  const loadController = vi.fn(async () => ({
    createZookeeperSessionController,
  }))

  return { controllers, createZookeeperSessionController, loadController }
}

async function startRuntime(
  services: Parameters<typeof createZookeeperRuntime>[0]
) {
  const loader = createControllerLoader()
  const runtime = createZookeeperRuntime(services, loader.loadController)
  runtime.start()
  await vi.waitFor(() => {
    expect(loader.createZookeeperSessionController).toHaveBeenCalledOnce()
  })
  return { ...loader, runtime }
}

async function homePromptFixture(registry: Registry) {
  const router = createNavigationService()
  const projects = createProjectSessionService(testFileOperations)
  const { services, isLoggedIn } = createServices()
  const user = signal<{ id: string }>({ id: crypto.randomUUID() })
  const auth = { ...services.auth.peek(), user } as AuthRegistryService
  router.connect(
    async (to: Destination | number, options?: NavigationOptions) => {
      router.commit({
        ...selectionEntry(router.selection.peek()),
        key: 'project',
        pathname: String(to),
        state: options?.state,
      })
    }
  )
  await registry.configure([
    zookeeperRuntimeRegistryItem,
    workspaceVisibility,
    homeComposerHandoff,
    composerDrafts,
    provide(shellSession, projects),
    provide(routerService, router),
    provide(authService, auth),
  ])
  const prompts = registry.required(zookeeperQuickPromptService)
  const sessions = registry.required(homeComposerPrompts)
  const path = '/shared'
  const project = { kind: 'local', path } as const
  const attachment = new File(['private'], 'drawing.txt')
  const open = () =>
    projects.openProject({
      contents: {
        path,
        name: 'Shared',
        children: [
          { name: 'main.kcl', path: path + '/main.kcl', children: null },
        ],
      },
      metadata: { title: 'Shared', readWriteAccess: true },
    })
  function send(design = false) {
    const tabs = createWorkspaceTabs()
    if (design)
      tabs.visitHome(
        '/home?workspace=design',
        'home:draft',
        undefined,
        'Design',
        true
      )
    else tabs.visitHome('/home')
    sessions.select(project)
    return prompts.openWithDraft(newProjectDestination(tabs, project), {
      projectPath: path,
      text: 'Private instructions',
      mode: 'fast',
      attachments: [attachment],
    })
  }
  const sendOrQueue = vi
    .fn<ZookeeperSessionController['sendOrQueue']>()
    .mockReturnValue(true)
  const controller = {
    ...createController(path).controller,
    sendOrQueue,
    isClearingChat: signal(false),
  }
  return {
    router,
    open,
    send,
    project,
    projects,
    prompts,
    sessions,
    controller,
    sendOrQueue,
    attachment,
    isLoggedIn,
    user,
  }
}

it('only loads reasoning modes on demand and discards them on account changes and sign-out', async () => {
  vi.stubGlobal('WebSocket', ControllableSetupWebSocket)
  ControllableSetupWebSocket.instances = []
  try {
    await using registry = new Registry()
    const { user, isLoggedIn } = await homePromptFixture(registry)
    const modes = registry.required(zookeeperHomeService).reasoningModes
    const sockets = ControllableSetupWebSocket.instances
    const listModes = JSON.stringify({ type: 'list_modes' })
    const response = {
      modes_response: {
        default_mode: 'deep',
        modes: [
          { id: 'deep', label: 'Deep', description: 'Thorough', icon: 'brain' },
        ],
      },
    }
    expect(sockets).toHaveLength(0)
    modes?.value?.loadFromHome('token')
    modes?.value?.loadFromHome('token')
    expect(sockets).toHaveLength(1)
    sockets[0].open()
    await vi.waitFor(() => expect(sockets[0].sentPayloads).toContain(listModes))
    user.value = { id: 'second' }
    expect(sockets[0].close).toHaveBeenCalled()
    sockets[0].receive(response)
    expect(modes?.value?.current.value).toBeUndefined()

    modes?.value?.loadFromHome('next')
    sockets[1].open()
    await vi.waitFor(() => expect(sockets[1].sentPayloads).toContain(listModes))
    sockets[1].receive(response, 'msgpack')
    expect(modes?.value?.current.value?.defaultMode).toBe('deep')
    expect(sockets[1].close).toHaveBeenCalled()
    modes?.value?.loadFromHome('next')
    expect(sockets).toHaveLength(2)
    isLoggedIn.value = false
    expect(modes?.value).toBeUndefined()
    isLoggedIn.value = true
    expect(modes?.value?.current.value).toBeUndefined()
  } finally {
    vi.unstubAllGlobals()
  }
})

it('discards an interrupted quick prompt on sign-out even if the same account returns', async () => {
  await using registry = new Registry()
  const { prompts, project, controller, isLoggedIn, sendOrQueue } =
    await homePromptFixture(registry)
  await prompts.openWithPrompt(project.path, 'Private instructions', {
    type: 'local',
    path: project.path,
  })
  isLoggedIn.value = false
  isLoggedIn.value = true
  prompts.attach(controller)
  expect(sendOrQueue).not.toHaveBeenCalled()
})

it.each(['canceled', 'failed'])(
  'releases a pending Home send when a superseding chat is %s',
  async (outcome) => {
    await using registry = new Registry()
    const { router, sessions, send, sendOrQueue, prompts, controller, open } =
      await homePromptFixture(registry)
    const pending = Promise.withResolvers<undefined>()
    const next = Promise.withResolvers<undefined>()
    const visit = testNavigation(
      [
        { path: '/local/*', loader: () => pending.promise },
        { path: '/other', loader: () => next.promise },
      ],
      { initialEntries: ['/home'] }
    )
    const disconnect = router.connect(
      visit.navigate,
      visit.navigation.cancelPending
    )
    try {
      const draft = registry
        .required(composerDraftService)
        .current.peek()
        .get(firstPromptKey())
      draft.setText('Private instructions')
      const result = vi.fn()
      const done = send().then(result)
      const switching = router.navigate('/other', { onCommit: vi.fn() })
      if (outcome === 'canceled') {
        router.cancelPending()
        next.resolve(undefined)
      } else next.reject(new Error('Cannot open this chat'))
      await switching
      expect(sessions.selection.peek()).toBeUndefined()
      await done
      expect(result).toHaveBeenCalledWith(false)
      expect(draft.text()).toBe('Private instructions')
      pending.resolve(undefined)
      prompts.attach(controller, open())
      expect(sendOrQueue).not.toHaveBeenCalled()
    } finally {
      pending.resolve(undefined)
      disconnect()
      visit.dispose()
    }
  }
)

it('releases a pending Home send on sign-out even when project navigation is blocked', async () => {
  await using registry = new Registry()
  const { send, router, isLoggedIn, open, prompts, controller, sendOrQueue } =
    await homePromptFixture(registry)
  const blocked = Promise.withResolvers<undefined>()
  router.connect(
    async (_to: Destination | number, options?: NavigationOptions) => {
      await blocked.promise
      router.commit({
        ...selectionEntry(router.selection.peek()),
        key: 'late-project',
        state: options?.state,
      })
    }
  )
  const done = send()
  isLoggedIn.value = false
  expect(await done).toBe(false)
  isLoggedIn.value = true
  blocked.resolve(undefined)
  await blocked.promise
  prompts.attach(controller, open())
  expect(sendOrQueue).not.toHaveBeenCalled()
})

it.each(['failed load', 'Back before chat connects'])(
  'does not send a pending Home draft on Forward after %s',
  async (reason) => {
    await using registry = new Registry()
    const { router, send, open, prompts, controller, sendOrQueue, sessions } =
      await homePromptFixture(registry)
    const home = selectionEntry(router.selection.peek())
    const opening = reason === 'failed load' ? undefined : open()
    const done = send()
    const destination = selectionEntry(router.selection.peek())
    if (!opening) expect(sessions.selection.peek()).toBeUndefined()
    router.commit(home)
    const reopened = opening ?? open()
    router.commit(destination)
    prompts.attach(controller, reopened)
    expect(sendOrQueue).not.toHaveBeenCalled()
    expect(await done).toBe(false)
  }
)

it.each(['timeout', 'failed connection'] as const)(
  'keeps the first prompt in the created project after a %s without a late send',
  async (reason) => {
    await using registry = new Registry()
    const {
      open,
      send,
      prompts,
      controller,
      sendOrQueue,
      attachment,
      sessions,
      project,
      router,
    } = await homePromptFixture(registry)
    const drafts = registry.required(composerDraftService).current.peek()
    const home = drafts.get(firstPromptKey())
    home.setText('Private instructions')
    home.setAttachments([{ file: attachment, isPastedText: false }])
    const opening = open()
    vi.useFakeTimers()
    try {
      const done = send()
      const location = selectionEntry(router.selection.peek())
      const selected = sessions.selection.peek()
      if (reason === 'timeout') await vi.advanceTimersByTimeAsync(15_000)
      else sessions.fail(selected)
      expect(sessions.failed.value).toBe(selected)
      expect(await done).toBe(false)
      const draft = drafts.get(firstPromptKey(project.path))
      expect(draft.text()).toBe('Private instructions')
      expect(draft.attachments()[0].file).toBe(attachment)
      expect(home.text()).toBe('')
      sessions.retry(selected)
      expect(sessions.selection.peek()).not.toBe(selected)
      expect(sessions.selection.peek()?.project).toEqual(project)
      expect(selectionEntry(router.selection.peek())).toEqual(location)
      prompts.attach(controller, opening)
      await vi.advanceTimersByTimeAsync(15_000)
      expect(sessions.failed.value).toBeUndefined()
      expect(sendOrQueue).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  }
)

it('keeps newer Home edits separate from a prompt the new project rejected', async () => {
  await using registry = new Registry()
  const { open, send, prompts, controller, sendOrQueue, attachment, project } =
    await homePromptFixture(registry)
  const drafts = registry.required(composerDraftService).current.peek()
  const opening = open()
  const done = send()
  const home = drafts.get(firstPromptKey())
  home.setText('A different design')
  sendOrQueue.mockReturnValue(false)
  prompts.attach(controller, opening)
  expect(await done).toBe(false)
  expect(home.text()).toBe('A different design')
  const draft = drafts.get(firstPromptKey(project.path))
  expect(draft.text()).toBe('Private instructions')
  expect(draft.attachments()[0].file).toBe(attachment)
})

it.each([
  { design: false, accepted: true },
  { design: false, accepted: false },
  { design: true, accepted: true },
  { design: true, accepted: false },
])(
  'acknowledges a draft only after its controller answers (design: $design, accepted: $accepted)',
  async ({ design, accepted }) => {
    await using registry = new Registry()
    const { open, send, router, prompts, controller, sendOrQueue, attachment } =
      await homePromptFixture(registry)
    const answered = vi.fn()
    const opening = open()
    const done = send(design).then(answered)
    const { state, pathname } = selectionEntry(router.selection.peek())
    if (design) {
      expect(pathname).toBe('/local/%2Fshared?workspace=modeling')
      expect(state).toMatchObject({
        workspaceTabId: 'home:draft',
        revealArea: { areaId: 'zookeeper.recent', keepVisibleIn: 'modeling' },
      })
      expect(state).not.toHaveProperty('newHomeProject')
    } else {
      expect(state).toMatchObject({
        workspaceTabId: 'home',
        newHomeProject: true,
      })
    }
    await Promise.resolve()
    expect(answered).not.toHaveBeenCalled()
    sendOrQueue.mockReturnValue(accepted)
    const detach = prompts.attach(controller, opening)
    await done
    expect(answered).toHaveBeenCalledExactlyOnceWith(accepted)
    detach()
    prompts.attach(controller, opening)
    expect(sendOrQueue).toHaveBeenCalledExactlyOnceWith(
      'Private instructions',
      'fast',
      [attachment]
    )
  }
)

it('waits for the previous conversation to clear before delivering a Home attachment once', async () => {
  await using registry = new Registry()
  const { open, send, prompts, controller, sendOrQueue, attachment } =
    await homePromptFixture(registry)
  const opening = open()
  controller.isClearingChat.value = true
  const accepted = send()
  prompts.attach(controller, opening)
  expect(sendOrQueue).not.toHaveBeenCalled()
  controller.isClearingChat.value = false
  expect(await accepted).toBe(true)
  expect(sendOrQueue).toHaveBeenCalledExactlyOnceWith(
    'Private instructions',
    'fast',
    [attachment]
  )
})

it.each([
  'account',
  'sign-out',
  'opening',
  'conversation',
  'redirect',
  'failure',
])(
  'keeps the Home draft out of another chat when interrupted by %s',
  async (reason) => {
    await using registry = new Registry()
    const {
      open,
      send,
      project,
      projects,
      router,
      user,
      isLoggedIn,
      prompts,
      sessions,
      controller,
      sendOrQueue,
    } = await homePromptFixture(registry)
    const opening = open()
    const done = send()
    switch (reason) {
      case 'account':
        user.value = { id: 'second' }
        break
      case 'sign-out':
        isLoggedIn.value = false
        break
      case 'opening':
        projects.suspend()
        break
      case 'conversation':
        sessions.select(project, 'existing')
        break
      case 'redirect':
        router.commit({
          ...selectionEntry(router.selection.peek()),
          key: 'other',
          state: null,
        })
        break
      case 'failure':
        sessions.cancel(sessions.selection.peek())
        break
    }
    expect(await done).toBe(false)
    isLoggedIn.value = true
    prompts.attach(controller, opening.signal.aborted ? open() : opening)
    expect(sendOrQueue).not.toHaveBeenCalled()
  }
)

it.each([
  [
    '/projects/Bracket A',
    { type: 'local', path: '/projects/Bracket A' },
    '/local/%2Fprojects%2FBracket%20A',
  ],
  ['/memory/part', { type: 'cloud', projectId: 'bracket' }, '/project/bracket'],
] as const)(
  'delivers a Home prompt once to the matching opening at %s',
  async (path, address, destination) => {
    const router = createNavigationService()
    router.commit({
      ...selectionEntry(router.selection.peek()),
      pathname: '/home',
      key: 'home',
    })
    const navigate = vi.fn(
      async (to: Destination | number, options?: NavigationOptions) => {
        if (typeof to !== 'string') throw new Error('Expected a project URL')
        router.commit({
          ...selectionEntry(router.selection.peek()),
          pathname: to,
          key: 'opened',
          state: options?.state,
        })
      }
    )
    router.connect(navigate)
    const registry = new Registry()
    try {
      await registry.configure([
        zookeeperRuntimeRegistryItem,
        provide(routerService, router),
      ])
      const prompts = registry.required(zookeeperQuickPromptService)
      const sendOrQueue = vi.fn()
      const previous = prompts.attach({
        ...createController('/other').controller,
        sendOrQueue,
      })
      await prompts.openWithPrompt(path, 'Add a hole', address)
      expect(selectionEntry(router.selection.peek()).pathname).toBe(destination)
      expect(sendOrQueue).not.toHaveBeenCalled()
      const detach = prompts.attach({
        ...createController(path).controller,
        sendOrQueue,
      })
      previous()
      expect(sendOrQueue).toHaveBeenCalledExactlyOnceWith(
        'Add a hole',
        undefined,
        []
      )
      detach()
      const close = prompts.attach({
        ...createController(path).controller,
        sendOrQueue,
      })
      expect(sendOrQueue).toHaveBeenCalledOnce()
      expect(navigate).toHaveBeenCalledOnce()
      close()
    } finally {
      await registry.dispose()
    }
  }
)

it.each([true, false])(
  'hands the Home conversation lock back to a reopened project (busy: %s)',
  async (busy) => {
    const { services, currentProject } = createServices()
    const shellPath = signal<string>()
    const { runtime, controllers } = await startRuntime({
      ...services,
      shellPath,
    })
    const registry = new Registry()
    const lifetime = new AbortController()
    try {
      currentProject.value = undefined
      const home = controllers[0]
      home.hasPendingWork.value = busy
      await registry.configure([zookeeperRuntimeRegistryItem])
      const sessions = registry.required(projectConnectionsService)
      const projects = createProjectSessionService(testFileOperations)
      const opening = projects.openProject(
        {
          contents: { name: 'project', path: '/project', children: [] },
          metadata: { title: 'project', readWriteAccess: true },
        },
        { reuse: true }
      )
      const deps = {
        projectReference: { path: '/project' },
        projectHost: { identity: () => opening },
      } as Extract<
        ZookeeperSessionControllerDependencies,
        { projectHost: unknown }
      >
      const shell = createController('/project')
      const start = vi.fn(() => shell.controller)
      shellPath.value = '/project'
      const connecting = sessions.connect(deps, start, lifetime.signal, () =>
        projects.retain(opening)
      )
      if (busy) {
        await Promise.resolve()
        expect(home.dispose).not.toHaveBeenCalled()
        expect(start).not.toHaveBeenCalled()
        home.hasPendingWork.value = false
      }
      expect(await connecting).toBe(shell.controller)
      expect(home.dispose).toHaveBeenCalledOnce()
      expect(start).toHaveBeenCalledOnce()
    } finally {
      lifetime.abort()
      await runtime.dispose()
      await registry.dispose()
    }
  }
)

it.each([false, true])(
  'remembers the chosen saved chat after releasing a project connection (busy: %s)',
  async (busy) => {
    await using registry = new Registry()
    await registry.configure([zookeeperRuntimeRegistryItem])
    const sessions = registry.required(projectConnectionsService)
    const opening = {}
    const path = '/bracket'
    const chat = createController(path)
    const selected = signal<string | undefined>('chosen')
    const history = signal(['chosen', 'latest'])
    const start = vi.fn((_: ZookeeperSessionControllerDependencies) => ({
      ...chat.controller,
      currentConversationId: selected,
      conversationIds: history,
    }))
    async function visit(
      identity: object,
      initialConversationId?: string | null
    ) {
      const lifetime = new AbortController()
      await sessions.connect(
        {
          projectReference: { path },
          projectHost: { identity: () => identity },
          initialConversationId,
        } as Extract<
          ZookeeperSessionControllerDependencies,
          { projectHost: unknown }
        >,
        start,
        lifetime.signal,
        () => () => {}
      )
      return lifetime
    }
    chat.hasPendingWork.value = busy
    const first = await visit(opening)
    first.abort()
    if (busy) {
      await Promise.resolve()
      expect(chat.dispose).not.toHaveBeenCalled()
      chat.hasPendingWork.value = false
    }
    await vi.waitFor(() => expect(chat.dispose).toHaveBeenCalledOnce())
    const returned = await visit(opening)
    expect(start.mock.lastCall?.[0]).toMatchObject({
      resumeConversationId: 'chosen',
    })
    // A brief visit can end before the history read completes.
    selected.value = undefined
    history.value = []
    returned.abort()
    await Promise.resolve()
    const again = await visit(opening)
    expect(start.mock.lastCall?.[0]).toMatchObject({
      resumeConversationId: 'chosen',
    })
    selected.value = 'chosen'
    history.value = ['chosen', 'latest']
    again.abort()
    await Promise.resolve()
    const reopened = await visit({})
    expect(start.mock.lastCall?.[0]).not.toMatchObject({
      resumeConversationId: 'chosen',
    })
    reopened.abort()
    await Promise.resolve()
    sessions.clear()
    await visit(opening)
    expect(start.mock.lastCall?.[0]).not.toMatchObject({
      resumeConversationId: 'chosen',
    })
  }
)

it('lists a new project in Recent Chats while its turn continues away from the tab', async () => {
  await using registry = new Registry()
  await registry.configure([zookeeperRuntimeRegistryItem, recentChatsArea])
  const sessions = registry.required(projectConnectionsService)
  const chats = registry.required(recentChatsService)
  const lifetime = new AbortController()
  const path = '/new-bracket'
  const opening = {}
  const { controller, hasPendingWork } = createController(path)
  hasPendingWork.value = true
  const details = signal<
    ReadonlyMap<
      string,
      { status: 'working' | 'complete'; summary: string; updatedAt: number }
    >
  >(
    new Map([
      [
        'turn',
        {
          status: 'complete',
          summary: 'Previous sketch',
          updatedAt: 1,
        },
      ],
    ])
  )
  const deps = {
    projectReference: {
      path,
      name: 'new-bracket',
      title: 'Bracket',
      readWriteAccess: true,
    },
    projectHost: { identity: () => opening },
  } as Extract<ZookeeperSessionControllerDependencies, { projectHost: unknown }>
  await sessions.connect(
    deps,
    () => ({
      ...controller,
      currentConversationId: signal('turn'),
      conversationIds: signal(['turn']),
      conversationDetails: details,
      quickPromptPreview: signal(undefined),
      queuedPromptCounts: signal(new Map()),
      isResumingInterruptedTurn: signal(false),
    }),
    lifetime.signal,
    () => () => {}
  )
  expect(chats.rows.value).toMatchObject([{ status: 'complete' }])
  // A new send can still be encoding, with the previous exchange's timestamp.
  details.value = new Map([
    ['turn', { status: 'working', summary: 'Sketch a bracket', updatedAt: 1 }],
  ])
  lifetime.abort()
  await Promise.resolve()
  expect(chats.rows.value).toMatchObject([
    {
      projectName: 'Bracket',
      label: 'Sketch a bracket',
      status: 'working',
      project: { localProjectPath: path },
    },
  ])
  hasPendingWork.value = false
  await vi.waitFor(() => expect(chats.rows.value).toEqual([]))
})

it('keeps Home prompts running independently and reconnects the original project on return', async () => {
  const registry = new Registry()
  const router = createNavigationService()
  let navigation = 0
  router.connect(
    async (to: Destination | number, options?: NavigationOptions) => {
      router.commit({
        ...selectionEntry(router.selection.peek()),
        pathname: String(to),
        key: String(++navigation),
        state: options?.state,
      })
    }
  )
  try {
    await registry.configure([
      zookeeperRuntimeRegistryItem,
      provide(routerService, router),
    ])
    const prompts = registry.required(zookeeperQuickPromptService)
    const sessions = registry.required(projectConnectionsService)
    function runningController(path: string) {
      const hasPendingWork = signal(false)
      const { controller, dispose } = createController(path)
      return {
        ...controller,
        dispose,
        hasPendingWork,
        sendOrQueue: vi.fn(() => {
          hasPendingWork.value = true
          return true
        }),
      }
    }
    const firstController = runningController('/A')
    const secondController = runningController('/B')
    const start = vi.fn((deps: ZookeeperSessionControllerDependencies) =>
      deps.projectReference.path === '/A' ? firstController : secondController
    )
    const projects = createProjectSessionService(testFileOperations)
    async function open(path: string, prompt?: string) {
      if (prompt)
        await prompts.openWithPrompt(path, prompt, { type: 'local', path })
      const lifetime = new AbortController()
      const opening = projects.openProject(
        {
          contents: { name: path, path, children: [] },
          metadata: { title: path, readWriteAccess: true },
        },
        { reuse: true }
      )
      const deps = {
        projectReference: { path },
        projectHost: { identity: () => opening },
      } as Extract<
        ZookeeperSessionControllerDependencies,
        { projectHost: unknown }
      >
      const controller = await sessions.connect(
        deps,
        start,
        lifetime.signal,
        () => projects.retain(opening)
      )
      if (!controller) throw new Error('Missing project conversation')
      const detach = prompts.attach(controller)
      return {
        controller,
        opening,
        leave() {
          projects.suspend()
          detach()
          lifetime.abort()
        },
      }
    }
    const a = await open('/A', 'Sketch a bracket')
    const first = start.mock.calls[0][0]
    if (!('projectHost' in first)) throw new Error('Expected shell host')
    a.leave()
    expect(a.opening.signal.aborted).toBe(false)
    expect(first.projectHost.identity()).toBeUndefined()
    const b = await open('/B', 'Make a hinge')
    b.leave()
    const returned = await open('/A')
    expect(start).toHaveBeenCalledTimes(2)
    expect(returned.opening).toBe(a.opening)
    expect(returned.controller).toBe(a.controller)
    expect(first.projectHost.identity()).toBe(returned.opening)
    expect(firstController.sendOrQueue).toHaveBeenCalledExactlyOnceWith(
      'Sketch a bracket',
      undefined,
      []
    )
    expect(secondController.sendOrQueue).toHaveBeenCalledExactlyOnceWith(
      'Make a hinge',
      undefined,
      []
    )
    expect(firstController.dispose).not.toHaveBeenCalled()
    expect(secondController.dispose).not.toHaveBeenCalled()
    secondController.hasPendingWork.value = false
    await vi.waitFor(() =>
      expect(secondController.dispose).toHaveBeenCalledOnce()
    )
    expect(sessions.forPath('/B')).toBeUndefined()
    expect(sessions.forPath('/A')).toBe(a.controller)
    await registry.dispose()
    expect(firstController.dispose).toHaveBeenCalledOnce()
    expect(b.opening.signal.aborted).toBe(true)
    expect(a.opening.signal.aborted).toBe(false)
    projects.suspend()
    expect(a.opening.signal.aborted).toBe(true)
  } finally {
    await registry.dispose()
  }
})

const first: HomeProjectEntry = {
  id: 'bracket',
  name: 'Bracket',
  source: 'local',
  status: 'local',
  localProjectPath: '/bracket',
  thumbnail: { type: 'remote', url: 'https://example.com/bracket.png' },
  readWriteAccess: true,
}
const second: HomeProjectEntry = {
  ...first,
  id: 'housing',
  name: 'Housing',
  localProjectPath: '/housing',
  thumbnail: undefined,
}
vi.mock('@src/lib/zookeeper/components/ZookeeperProjectDrawer', () => ({
  ZookeeperProjectDrawer: ({
    openProject,
  }: ComponentProps<typeof ZookeeperProjectDrawer>) =>
    [first, second].map((project) =>
      createElement(
        'button',
        {
          key: project.id,
          onClick: () => void openProject(project, project.id),
        },
        project.name
      )
    ),
}))

it('reveals the current chat locally and waits for the destination controller when switching projects from the sidebar', async () => {
  const registry = new Registry()
  const router = createNavigationService()
  const navigate = vi.fn(
    async (to: Destination | number, options?: NavigationOptions) => {
      router.commit({
        ...selectionEntry(router.selection.peek()),
        pathname: String(to),
        key: 'housing',
        state: options?.state,
      })
    }
  )
  router.connect(navigate)
  const open = vi.fn(async () => ({
    address: { type: 'local', path: '/housing' },
    localProjectPath: '/housing',
  }))
  const currentProject = signal({
    contents: { path: '/bracket' },
    metadata: {},
  })
  const controllerFor = (path: string) => ({
    ...createController(path).controller,
    isClearingChat: signal(false),
    conversationIds: signal(['bracket', 'housing']),
    openConversation: vi.fn(async () => undefined),
  })
  try {
    await registry.configure([
      workspaceVisibility,
      zookeeperRuntimeRegistryItem,
      provide(shellSession, {
        currentProject,
        listFiles: () => [],
      } as unknown as ShellSession),
      provide(routerService, router),
      provide(homeProjectActionsService, {
        open,
      } as unknown as HomeProjectActionsService),
    ])
    const prompts = registry.required(zookeeperQuickPromptService)
    const bracket = controllerFor('/bracket')
    prompts.attach(bracket)
    const arrangement = createArrangement({
      id: 'chat-test',
      defaultScope: 'project',
      defaultVersion: 1,
      label: 'Chat',
      layout: area('chat', 'project', 'ttc', true),
    })
    registry.required(workspaceVisibilityService).attach(arrangement)
    expect(registry.get(workspaceAreasFacet)).not.toContainEqual(
      expect.objectContaining({ id: ZOOKEEPER_PROJECT_DRAWER })
    )
    const Drawer = registry
      .get(layoutPaneToolbarsFacet)
      .get(ZOOKEEPER_PROJECT_DRAWER)
    if (!Drawer) throw new Error('Missing sidebar drawer')
    render(createElement(Drawer))
    fireEvent.click(await screen.findByRole('button', { name: 'Bracket' }))
    expect(bracket.openConversation).toHaveBeenCalledExactlyOnceWith('bracket')
    expect(arrangement.get()).toMatchObject({
      id: 'chat',
      collapsed: false,
    })
    expect(open).not.toHaveBeenCalled()
    expect(navigate).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Housing' }))
    await waitFor(() =>
      expect(selectionEntry(router.selection.peek()).pathname).toBe(
        '/local/%2Fhousing'
      )
    )
    expect(bracket.openConversation).toHaveBeenCalledOnce()
    const housing = controllerFor('/housing')
    currentProject.value = { contents: { path: '/housing' }, metadata: {} }
    prompts.attach(housing)
    expect(housing.openConversation).toHaveBeenCalledExactlyOnceWith('housing')
    expect(navigate).toHaveBeenCalledOnce()
  } finally {
    await registry.dispose()
  }
})

it.each([5, 50])(
  'defers all %i cloud manifests until a chat list opens and shares reads across views',
  async (count) => {
    const { services } = createServices()
    const gate = Promise.withResolvers<string>()
    const read = vi.fn((_id: string) => gate.promise)
    const projects = Array.from({ length: count }, (_, index) => {
      const id = String(index)
      return {
        id,
        name: id,
        source: 'remote' as const,
        status: 'cloud-only' as const,
        readWriteAccess: true,
        projectPath: '/cloud/' + id,
        remoteProjectId: id,
        readProjectSettings: async () => ({ contents: await read(id) }),
      }
    })
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(Response.json({ items: [], next_page: null }))
    try {
      await using registry = new Registry()
      await registry.configure([
        zookeeperRuntimeRegistryItem,
        homeComposerHandoff,
        recentChatsArea,
        provide(authService, {
          ...services.auth.value,
          user: signal({ id: 'account' }),
        } as AuthRegistryService),
        provide(fileOperationsService, services.fileOperations.value),
        contribute(homeProjectEntriesFacet, () => projects),
      ])
      const history = registry.required(zookeeperHomeService).history!
      expect(read).not.toHaveBeenCalled()
      const close = history.observeProjects()
      const closeSecond = history.observeProjects()
      expect(read).toHaveBeenCalledTimes(4)
      close()
      closeSecond()
      gate.resolve('title = "Cloud"')
      await vi.waitFor(() => expect(history.discovering.value).toBe(false))
      expect(read).toHaveBeenCalledTimes(4)
      const stop = history.observeProjects()
      await vi.waitFor(() => expect(history.discovering.value).toBe(false))
      expect(read.mock.calls.map(([id]) => id)).toEqual(
        projects.map(({ id }) => id)
      )
      stop()
      const closeCached = history.observeProjects()
      expect(read).toHaveBeenCalledTimes(count)
      closeCached()
    } finally {
      fetch.mockRestore()
    }
  }
)

it('reads saved chat metadata for other projects when the drawer requests it in a directly opened shell', async () => {
  const { services } = createServices()
  const readProjectSettings = vi.fn(async () => ({ contents: '' }))
  const registry = new Registry()
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(Response.json({ items: [], next_page: null }))
  try {
    await registry.configure([
      zookeeperRuntimeRegistryItem,
      provide(shellSession, {
        currentProject: signal({
          contents: { path: '/bracket' },
          metadata: {},
        }),
        listFiles: () => [],
      } as unknown as ShellSession),
      provide(authService, {
        ...services.auth.value,
        user: signal({ id: 'account' }),
      } as AuthRegistryService),
      provide(fileOperationsService, services.fileOperations.value),
      contribute(homeProjectEntriesFacet, () => [
        { ...second, readProjectSettings },
      ]),
    ])
    expect(readProjectSettings).not.toHaveBeenCalled()
    const stop = registry
      .required(zookeeperHomeService)
      .history!.observeProjects()
    expect(readProjectSettings).toHaveBeenCalledOnce()
    stop()
  } finally {
    await registry.dispose()
    fetch.mockRestore()
  }
})

it('switches projects from the sidebar and reveals a missing chat Area once', async () => {
  const registry = new Registry()
  const router = createNavigationService()
  router.connect(
    async (to: Destination | number, options?: NavigationOptions) => {
      router.commit({
        ...selectionEntry(router.selection.peek()),
        pathname: String(to),
        key: 'project',
        state: options?.state,
      })
    }
  )
  const currentProject = signal({
    contents: { path: '/housing' },
    metadata: {},
  })
  try {
    await registry.configure([
      workspaceVisibility,
      zookeeperRuntimeRegistryItem,
      provide(shellSession, {
        currentProject,
        listFiles: () => [],
      } as unknown as ShellSession),
      provide(routerService, router),
      provide(homeProjectActionsService, {
        open: async () => ({
          address: { type: 'local', path: '/bracket' },
          localProjectPath: '/bracket',
        }),
      } as unknown as HomeProjectActionsService),
    ])
    const Drawer = registry
      .get(layoutPaneToolbarsFacet)
      .get(ZOOKEEPER_PROJECT_DRAWER)
    if (!Drawer) throw new Error('Missing sidebar drawer')
    render(createElement(Drawer))
    fireEvent.click(await screen.findByRole('button', { name: 'Bracket' }))
    await waitFor(() =>
      expect(selectionEntry(router.selection.peek()).pathname).toBe(
        '/local/%2Fbracket'
      )
    )
    currentProject.value = { contents: { path: '/bracket' }, metadata: {} }
    const arrangement = createArrangement(
      {
        id: 'files-only',
        defaultScope: 'project',
        defaultVersion: 1,
        label: 'Files',
        layout: area('files', 'project'),
      },
      undefined,
      { getItem: () => null, setItem: vi.fn() }
    )
    registry.required(workspaceVisibilityService).attach(arrangement)
    const openConversation = vi.fn(async () => undefined)
    registry.required(zookeeperQuickPromptService).attach({
      ...createController('/bracket').controller,
      isClearingChat: signal(false),
      conversationIds: signal(['bracket']),
      openConversation,
    })
    expect(openConversation).toHaveBeenCalledExactlyOnceWith('bracket')
    fireEvent.click(screen.getByRole('button', { name: 'Bracket' }))
    expect(arrangement.get()).toMatchObject({
      children: [
        { id: 'files' },
        { areaId: 'ttc', scope: 'project', collapsed: false },
      ],
    })
  } finally {
    await registry.dispose()
  }
})

it('keeps the latest drawer preview until that project is rendered', async () => {
  const { services, currentProject, projectFixture } = createServices()
  const stopExecution = vi.fn(async () => {})
  projectFixture.kclManager.stopExecutionForProjectSwitch = stopExecution
  const bracket = {
    address: { type: 'local' as const, path: '/bracket' },
    localProjectPath: '/bracket',
    defaultFile: '/bracket/main.kcl',
  }
  const housing = {
    address: { type: 'local' as const, path: '/housing' },
    localProjectPath: '/housing',
    defaultFile: '/housing/main.kcl',
  }
  const openHousing = Promise.withResolvers<HomeProjectOpenResult>()
  const finishBracketNavigation = Promise.withResolvers<undefined>()
  const loadHousingModel = Promise.withResolvers<undefined>()
  const open = vi.fn<HomeProjectActionsService['open']>((project) =>
    project === first ? Promise.resolve(bracket) : openHousing.promise
  )
  const router = createNavigationService()
  const navigate = vi.fn(
    async (to: Destination | number, options?: NavigationOptions) => {
      if (typeof to !== 'string') throw new Error('Expected a file route')
      const isBracket = to === '/local/%2Fbracket'
      if (isBracket) await finishBracketNavigation.promise
      const path = isBracket
        ? bracket.localProjectPath
        : housing.localProjectPath
      const opened = createProject(path)
      Object.assign(opened.project, { path })
      Object.assign(opened.kclManager, {
        sceneInfra: {
          localRenderer: isBracket
            ? null
            : { modelLoadSettled: loadHousingModel.promise },
        },
      })
      currentProject.value = opened.project
      router.commit({
        ...selectionEntry(router.selection.peek()),
        pathname: to,
        key: path,
        state: options?.state,
      })
    }
  )
  router.connect(navigate)
  const registry = new Registry()
  try {
    await registry.configure([
      zookeeperRuntimeRegistryItem,
      provide(projectSession, services.projectSession.value),
      provide(fileOperationsService, services.fileOperations.value),
      provide(routerService, router),
      provide(homeProjectActionsService, {
        open,
      } as unknown as HomeProjectActionsService),
    ])
    const Drawer = registry
      .get(layoutPaneToolbarsFacet)
      .get(ZOOKEEPER_PROJECT_DRAWER)
    const Overlay = registry
      .get(engineSceneViewExtensionsFacet)
      .find(({ id }) => id === 'zookeeper.project-switch')?.Component
    if (!Drawer || !Overlay)
      throw new Error('Expected the drawer and its scene overlay')
    render([
      createElement(Drawer, { key: 'drawer' }),
      createElement(Overlay, {
        key: 'overlay',
        modelingState: {} as EngineSceneViewExtensionProps['modelingState'],
        modelingSend: vi.fn(),
        sketchSolveDimming: 0,
        setSketchSolveDimming: vi.fn(),
      }),
    ])
    const preview = () =>
      screen.getByRole('status', { name: 'Switching projects' })
    fireEvent.click(await screen.findByRole('button', { name: 'Bracket' }))
    expect(within(preview()).getByRole('presentation')).toHaveAttribute(
      'src',
      'https://example.com/bracket.png'
    )
    expect(stopExecution).toHaveBeenCalled()
    await waitFor(() => expect(navigate).toHaveBeenCalledTimes(1))

    fireEvent.click(screen.getByRole('button', { name: 'Housing' }))
    expect(within(preview()).queryByRole('presentation')).toBeNull()
    await act(async () => finishBracketNavigation.resolve(undefined))
    expect(preview()).toBeVisible()

    await act(async () => openHousing.resolve(housing))
    expect(selectionEntry(router.selection.peek()).pathname).toBe(
      '/local/%2Fhousing'
    )
    expect(preview()).toBeVisible()
    await act(async () => loadHousingModel.resolve(undefined))
    expect(
      screen.queryByRole('status', { name: 'Switching projects' })
    ).toBeNull()
  } finally {
    await registry.dispose()
  }
})

describe('Zookeeper runtime', () => {
  it('provides only live projects from configured directory libraries', async () => {
    const { services } = createServices({
      librarySettings: [
        {
          title: 'Local Projects',
          path: '/library',
          type: DIRECTORY_PROJECT_LIBRARY_TYPE,
        },
        {
          title: 'Personal Cloud',
          path: '/cloud',
          type: CLOUD_PROJECT_LIBRARY_TYPE,
        },
      ],
    })
    const entries = signal<HomeProjectEntryContribution[]>([])
    const { createZookeeperSessionController } = createControllerLoader()
    const registry = new Registry()
    vi.doMock('@src/lib/zookeeper/registry/controller', () => ({
      createZookeeperSessionController,
    }))

    try {
      await registry.configure([
        zookeeperRuntimeRegistryItem,
        contribute(homeProjectEntriesFacet, () => entries.value),
        provide(authService, services.auth.value),
        provide(billingService, services.billing.value),
        provide(fileOperationsService, services.fileOperations.value),
        provide(projectOperationsService, services.projectOperations.value),
        provide(projectSession, services.projectSession.value),
        provide(settingsService, services.settings.value),
      ])
      await vi.waitFor(() => {
        expect(createZookeeperSessionController).toHaveBeenCalledOnce()
      })
      const libraryProjects =
        createZookeeperSessionController.mock.calls[0]?.[0].libraryProjects
      expect(libraryProjects?.value).toEqual([])

      const localProject = {
        source: 'local',
        status: 'local',
        name: 'Reference',
        localProjectPath: '/library/reference',
        libraryIds: [DEFAULT_PROJECT_LIBRARY_ID],
        readWriteAccess: true,
      } satisfies HomeProjectEntryContribution
      const cloudRealization = {
        source: 'local',
        status: 'local',
        name: 'Cloud reference',
        localProjectPath: '/cloud/reference',
        libraryIds: [PERSONAL_CLOUD_PROJECT_LIBRARY_ID],
        readWriteAccess: true,
      } satisfies HomeProjectEntryContribution
      entries.value = [localProject, cloudRealization]

      expect(libraryProjects?.value).toEqual([
        expect.objectContaining(localProject),
      ])
    } finally {
      vi.doUnmock('@src/lib/zookeeper/registry/controller')
      await registry.dispose()
    }
  })

  it('starts without waiting for the pane once auth is hydrated', async () => {
    const { services, token } = createServices({ apiToken: '' })
    const { createZookeeperSessionController, loadController } =
      createControllerLoader()
    const runtime = createZookeeperRuntime(services, loadController)
    runtime.start()

    await Promise.resolve()
    expect(loadController).not.toHaveBeenCalled()

    token.value = 'hydrated-token'

    await vi.waitFor(() => {
      expect(createZookeeperSessionController).toHaveBeenCalledOnce()
    })
    expect(createZookeeperSessionController).toHaveBeenCalledWith(
      expect.objectContaining({
        apiToken: 'hydrated-token',
        projectReference: expect.objectContaining({ path: '/project' }),
      })
    )

    await runtime.dispose()
  })

  it('keeps project modes on token refresh and replaces them on account switch', async () => {
    const { services, token } = createServices()
    const user = signal({ id: 'first' })
    services.auth.value = {
      ...services.auth.value,
      user,
    } as AuthRegistryService
    const { runtime, createZookeeperSessionController, controllers } =
      await startRuntime(services)
    try {
      const first = createZookeeperSessionController.mock.calls[0][0]
      expect(first.reasoningModes).toBeDefined()
      token.value = 'refreshed'
      expect(runtime.reasoningModes.value).toBe(first.reasoningModes)
      expect(controllers[0].dispose).not.toHaveBeenCalled()

      user.value = { id: 'second' }
      expect(controllers[0].dispose).toHaveBeenCalledOnce()
      await vi.waitFor(() =>
        expect(createZookeeperSessionController).toHaveBeenCalledTimes(2)
      )
      const next = createZookeeperSessionController.mock.calls[1][0]
      expect(next.reasoningModes).not.toBe(first.reasoningModes)
      expect(next.reasoningModes).toBe(runtime.reasoningModes.value)
    } finally {
      await runtime.dispose()
    }
  })

  it('starts a session only while the project is editable', async () => {
    const { readOnly, services } = createServices()
    readOnly.value = true
    const { controllers, createZookeeperSessionController, loadController } =
      createControllerLoader()
    const runtime = createZookeeperRuntime(services, loadController)
    runtime.start()
    try {
      await Promise.resolve()
      expect(runtime.readOnlyProject.value?.path).toBe('/project')
      expect(loadController).not.toHaveBeenCalled()

      readOnly.value = false
      await vi.waitFor(() => {
        expect(createZookeeperSessionController).toHaveBeenCalledOnce()
      })

      readOnly.value = true
      expect(runtime.session.value).toBeUndefined()
      expect(controllers[0].dispose).toHaveBeenCalledOnce()
    } finally {
      await runtime.dispose()
    }
  })

  it('waits for the executing editor and file before starting', async () => {
    const { projectFixture, services } = createServices()
    const { createZookeeperSessionController, loadController } =
      createControllerLoader()
    projectFixture.executingEditor.value = undefined
    projectFixture.executingFileEntry.value = undefined
    const runtime = createZookeeperRuntime(services, loadController)
    runtime.start()

    await Promise.resolve()
    expect(loadController).not.toHaveBeenCalled()

    projectFixture.executingEditor.value = projectFixture.kclManager
    await Promise.resolve()
    expect(loadController).not.toHaveBeenCalled()

    projectFixture.executingFileEntry.value = {
      path: projectFixture.kclManager.path,
    } as FileEntry

    await vi.waitFor(() => {
      expect(createZookeeperSessionController).toHaveBeenCalledOnce()
    })
    expect(createZookeeperSessionController).toHaveBeenCalledWith(
      expect.objectContaining({
        kclManager: projectFixture.kclManager,
        projectReference: expect.objectContaining({ path: '/project' }),
      })
    )
    expect(
      createZookeeperSessionController.mock.calls[0]?.[0].project.value
    ).toBe(projectFixture.project)

    await runtime.dispose()
  })

  it('ignores incomplete project values until the session is ready', async () => {
    const { currentProject, projectFixture, services } = createServices()
    const { createZookeeperSessionController, loadController } =
      createControllerLoader()
    currentProject.value = {} as ZDSProject
    const runtime = createZookeeperRuntime(services, loadController)
    runtime.start()

    await Promise.resolve()
    expect(runtime.currentProject.value).toBeUndefined()
    expect(loadController).not.toHaveBeenCalled()

    currentProject.value = projectFixture.project

    await vi.waitFor(() => {
      expect(createZookeeperSessionController).toHaveBeenCalledOnce()
    })

    await runtime.dispose()
  })

  it('updates auth in place without replacing the controller', async () => {
    const { services, token } = createServices()
    const { controllers, createZookeeperSessionController, runtime } =
      await startRuntime(services)
    expect(runtime.session.value).toBe(controllers[0]?.controller)
    const session = runtime.session.value

    token.value = 'rotated-token'

    await vi.waitFor(() => {
      expect(controllers[0]?.updateAuthToken).toHaveBeenCalledWith(
        'rotated-token'
      )
    })
    expect(runtime.session.value).toBe(session)
    expect(createZookeeperSessionController).toHaveBeenCalledOnce()

    await runtime.dispose()
  })

  it('rebinds the conversation when the executing editor is replaced', async () => {
    const { projectFixture, services } = createServices()
    const { controllers, createZookeeperSessionController, runtime } =
      await startRuntime(services)

    const replacement = {
      path: projectFixture.kclManager.path,
    } as KclManager
    projectFixture.executingEditor.value = replacement

    await vi.waitFor(() => {
      expect(controllers[0]?.rebindEditor).toHaveBeenCalledWith(replacement)
    })
    expect(controllers[0]?.dispose).not.toHaveBeenCalled()
    expect(createZookeeperSessionController).toHaveBeenCalledOnce()
    expect(runtime.session.value).toBe(controllers[0]?.controller)

    await runtime.dispose()
  })

  it('retains the controller while the same editor switches files', async () => {
    const { projectFixture, services } = createServices()
    const {
      controllers,
      createZookeeperSessionController,
      loadController,
      runtime,
    } = await startRuntime(services)

    projectFixture.kclManager.path = '/project/other.kcl'
    await Promise.resolve()

    expect(controllers[0]?.dispose).not.toHaveBeenCalled()
    expect(createZookeeperSessionController).toHaveBeenCalledOnce()

    projectFixture.executingFileEntry.value = {
      path: projectFixture.kclManager.path,
    } as FileEntry

    expect(runtime.session.value).toBe(controllers[0]?.controller)
    expect(loadController).toHaveBeenCalledOnce()

    await runtime.dispose()
  })

  it('retains the controller through a temporary executing editor gap', async () => {
    const { projectFixture, services } = createServices()
    const { controllers, loadController, runtime } =
      await startRuntime(services)

    projectFixture.executingEditor.value = undefined
    await Promise.resolve()

    expect(runtime.session.value).toBe(controllers[0]?.controller)
    expect(controllers[0]?.dispose).not.toHaveBeenCalled()

    projectFixture.executingEditor.value = projectFixture.kclManager

    expect(runtime.session.value).toBe(controllers[0]?.controller)
    expect(loadController).toHaveBeenCalledOnce()

    await runtime.dispose()
  })

  it('retains the controller when a file route republishes the same project', async () => {
    const { currentProject, projectFixture, services } = createServices()
    const { controllers, loadController, runtime } =
      await startRuntime(services)

    currentProject.value = createProject(
      '/project',
      true,
      projectFixture.kclManager
    ).project

    expect(runtime.session.value).toBe(controllers[0]?.controller)
    expect(controllers[0]?.dispose).not.toHaveBeenCalled()
    expect(loadController).toHaveBeenCalledOnce()

    await runtime.dispose()
  })

  it('uses the matching settings ID when project metadata is stale', async () => {
    const { projectFixture, services } = createServices()
    projectFixture.project.projectIORefSignal.value = {
      ...projectFixture.project.projectIORefSignal.value,
      projectId: otherProjectId,
    }
    const { createZookeeperSessionController, loadController } =
      createControllerLoader()
    const runtime = createZookeeperRuntime(services, loadController)
    runtime.start()

    await vi.waitFor(() => {
      expect(createZookeeperSessionController).toHaveBeenCalledOnce()
    })
    expect(createZookeeperSessionController).toHaveBeenCalledWith(
      expect.objectContaining({ projectId })
    )

    await runtime.dispose()
  })

  it('waits for settings to identify the active project', async () => {
    const { services, setSettingsProject } = createServices()
    setSettingsProject('/next-project', otherProjectId)
    const { createZookeeperSessionController, loadController } =
      createControllerLoader()
    const runtime = createZookeeperRuntime(services, loadController)
    runtime.start()

    await Promise.resolve()
    expect(loadController).not.toHaveBeenCalled()

    setSettingsProject('/project', projectId)
    await vi.waitFor(() => {
      expect(createZookeeperSessionController).toHaveBeenCalledOnce()
    })

    await runtime.dispose()
  })

  it('keeps the active session while settings switch projects', async () => {
    const { projectFixture, services, setSettingsProject } = createServices()
    const { controllers, createZookeeperSessionController, runtime } =
      await startRuntime(services)

    setSettingsProject('/next-project', otherProjectId)
    projectFixture.project.projectIORefSignal.value = {
      ...projectFixture.project.projectIORefSignal.value,
      projectId: undefined,
    }
    expect(controllers[0]?.dispose).not.toHaveBeenCalled()
    expect(createZookeeperSessionController).toHaveBeenCalledOnce()

    setSettingsProject('/project', otherProjectId)

    await vi.waitFor(() => {
      expect(controllers[0]?.dispose).toHaveBeenCalledOnce()
      expect(createZookeeperSessionController).toHaveBeenCalledTimes(2)
    })
    expect(createZookeeperSessionController).toHaveBeenLastCalledWith(
      expect.objectContaining({ projectId: otherProjectId })
    )

    await runtime.dispose()
  })

  it('retains the controller when the project session signal is rewrapped', async () => {
    const { projectFixture, services } = createServices()
    const { controllers, createZookeeperSessionController, runtime } =
      await startRuntime(services)

    const replacementProject = createProject(
      '/project',
      true,
      projectFixture.kclManager
    ).project
    services.projectSession.value = {
      ...services.projectSession.value,
      project: signal(replacementProject),
    }

    expect(runtime.session.value).toBe(controllers[0]?.controller)
    expect(controllers[0]?.dispose).not.toHaveBeenCalled()
    expect(createZookeeperSessionController).toHaveBeenCalledOnce()
    expect(
      createZookeeperSessionController.mock.calls[0]?.[0].project.value
    ).toBe(replacementProject)

    await runtime.dispose()
  })

  it('retains an active controller through a transient blank token', async () => {
    const { services, token } = createServices()
    const { controllers, createZookeeperSessionController, runtime } =
      await startRuntime(services)
    const session = runtime.session.value

    token.value = ''
    await vi.waitFor(() => {
      expect(controllers[0]?.updateAuthToken).toHaveBeenCalledWith('')
    })
    expect(runtime.session.value).toBe(session)
    expect(controllers[0]?.dispose).not.toHaveBeenCalled()

    token.value = 'refreshed-token'
    await vi.waitFor(() => {
      expect(controllers[0]?.updateAuthToken).toHaveBeenLastCalledWith(
        'refreshed-token'
      )
    })
    expect(runtime.session.value).toBe(session)
    expect(createZookeeperSessionController).toHaveBeenCalledOnce()

    await runtime.dispose()
  })

  it('stops on auth loss and starts fresh after login', async () => {
    const { isLoggedIn, services } = createServices()
    const { controllers, createZookeeperSessionController, runtime } =
      await startRuntime(services)

    isLoggedIn.value = false
    await vi.waitFor(() => {
      expect(controllers[0]?.dispose).toHaveBeenCalledOnce()
    })
    expect(runtime.session.value).toBeUndefined()

    isLoggedIn.value = true
    await vi.waitFor(() => {
      expect(createZookeeperSessionController).toHaveBeenCalledTimes(2)
    })
    expect(runtime.session.value).toBe(controllers[1]?.controller)

    await runtime.dispose()
  })

  it('keeps the first project conversation running while starting another', async () => {
    const { currentProject, services, setSettingsProject } = createServices({
      projectPath: '/first',
    })
    const { controllers, createZookeeperSessionController, runtime } =
      await startRuntime(services)
    expect(runtime.session.value).toBe(controllers[0]?.controller)
    setSettingsProject('/second', projectId)
    currentProject.value = createProject('/second').project

    await vi.waitFor(() => {
      expect(createZookeeperSessionController).toHaveBeenCalledTimes(2)
    })
    expect(controllers[0]?.dispose).not.toHaveBeenCalled()
    expect(runtime.session.value).toBe(controllers[1]?.controller)
    expect(runtime.sessions.value.map((entry) => entry.projectPath)).toEqual([
      '/first',
      '/second',
    ])

    await runtime.dispose()
    expect(controllers[0]?.dispose).toHaveBeenCalledOnce()
    expect(controllers[1]?.dispose).toHaveBeenCalledOnce()
  })

  it('keeps a project session alive when the app reuses its editor for another project', async () => {
    const { currentProject, projectFixture, services, setSettingsProject } =
      createServices({ projectPath: '/first' })
    const { controllers, createZookeeperSessionController, runtime } =
      await startRuntime(services)
    setSettingsProject('/second', projectId)
    const second = createProject('/second', true, projectFixture.kclManager)
    projectFixture.kclManager.path = '/second/main.kcl'
    currentProject.value = second.project
    await vi.waitFor(() =>
      expect(createZookeeperSessionController).toHaveBeenCalledTimes(2)
    )
    expect(controllers[0]?.dispose).not.toHaveBeenCalled()
    expect(runtime.sessions.value.map((entry) => entry.projectPath)).toEqual([
      '/first',
      '/second',
    ])
    await runtime.dispose()
  })

  it('keeps a pending session with its original project after navigation', async () => {
    const { services, currentProject, setSettingsProject } = createServices({
      projectPath: '/first',
    })
    const { loadController, controllers } = createControllerLoader()
    const loading =
      Promise.withResolvers<Awaited<ReturnType<typeof loadController>>>()
    const runtime = createZookeeperRuntime(services, () => loading.promise)
    try {
      runtime.start()
      setSettingsProject('/second', otherProjectId)
      currentProject.value = createProject(
        '/second',
        true,
        undefined,
        otherProjectId
      ).project
      loading.resolve(await loadController())

      await vi.waitFor(() => {
        expect(
          runtime.sessions.value.map(
            (session) => session.controller.projectPath
          )
        ).toEqual(['/first', '/second'])
        expect(runtime.session.value).toBe(controllers[1]?.controller)
      })
    } finally {
      await runtime.dispose()
    }
  })

  it('does not create a controller when disposed during its lazy load', async () => {
    const { services } = createServices()
    const controllerModule = Promise.withResolvers<{
      createZookeeperSessionController: (
        deps: LegacyZookeeperSessionControllerDependencies
      ) => ZookeeperSessionController
    }>()
    const createZookeeperSessionController = vi.fn(
      (deps: LegacyZookeeperSessionControllerDependencies) =>
        createController(deps.projectReference.path).controller
    )
    const loadController = vi.fn(() => controllerModule.promise)
    const runtime = createZookeeperRuntime(services, loadController)
    runtime.start()

    await Promise.resolve()
    expect(loadController).toHaveBeenCalledOnce()

    await runtime.dispose()
    controllerModule.resolve({ createZookeeperSessionController })
    await Promise.resolve()
    await Promise.resolve()

    expect(createZookeeperSessionController).not.toHaveBeenCalled()
    expect(runtime.session.value).toBeUndefined()
  })

  it('retries a failed controller load after a delay', async () => {
    vi.useFakeTimers()
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

    try {
      const { services } = createServices()
      const { controller } = createController('/project')
      const createZookeeperSessionController = vi.fn(() => controller)
      const loadController = vi
        .fn()
        .mockRejectedValueOnce(new Error('first load failed'))
        .mockRejectedValueOnce(new Error('second load failed'))
        .mockResolvedValue({ createZookeeperSessionController })
      const runtime = createZookeeperRuntime(services, loadController)
      runtime.start()

      await vi.advanceTimersByTimeAsync(0)
      expect(loadController).toHaveBeenCalledOnce()

      await vi.advanceTimersByTimeAsync(999)
      expect(loadController).toHaveBeenCalledOnce()

      await vi.advanceTimersByTimeAsync(1_000)
      expect(loadController).toHaveBeenCalledTimes(2)

      await vi.advanceTimersByTimeAsync(1)
      expect(loadController).toHaveBeenCalledTimes(3)
      expect(createZookeeperSessionController).toHaveBeenCalledOnce()
      expect(runtime.session.value).toBe(controller)

      await runtime.dispose()
    } finally {
      consoleError.mockRestore()
      vi.useRealTimers()
    }
  })

  it('cancels a pending controller load retry when disposed', async () => {
    vi.useFakeTimers()
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

    try {
      const { services } = createServices()
      const loadController = vi.fn().mockRejectedValue(new Error('load failed'))
      const runtime = createZookeeperRuntime(services, loadController)
      runtime.start()

      await vi.advanceTimersByTimeAsync(0)
      expect(loadController).toHaveBeenCalledOnce()

      await runtime.dispose()
      await vi.runAllTimersAsync()

      expect(loadController).toHaveBeenCalledOnce()
    } finally {
      consoleError.mockRestore()
      vi.useRealTimers()
    }
  })

  it('returns an in-progress project drain and gates the next runtime by editor', async () => {
    const { currentProject, projectFixture, services, setSettingsProject } =
      createServices({ projectPath: '/first' })
    const drain = Promise.withResolvers<undefined>()
    const firstController = createController('/first', drain.promise)
    const firstFactory = vi.fn(() => firstController.controller)
    const firstRuntime = createZookeeperRuntime(
      services,
      vi.fn(async () => ({
        createZookeeperSessionController: firstFactory,
      }))
    )
    firstRuntime.start()

    await vi.waitFor(() => expect(firstFactory).toHaveBeenCalledOnce())
    const firstDisposal = firstRuntime.dispose()
    await vi.waitFor(() => expect(firstController.dispose).toHaveBeenCalled())
    projectFixture.kclManager.path = '/second/main.kcl'
    setSettingsProject('/second', projectId)
    currentProject.value = createProject(
      '/second',
      true,
      projectFixture.kclManager
    ).project
    let firstDisposalFinished = false
    void firstDisposal.then(() => {
      firstDisposalFinished = true
    })
    await Promise.resolve()
    expect(firstDisposalFinished).toBe(false)

    const secondLoader = createControllerLoader()
    const secondRuntime = createZookeeperRuntime(
      services,
      secondLoader.loadController
    )
    secondRuntime.start()
    await Promise.resolve()
    await Promise.resolve()

    expect(secondLoader.loadController).not.toHaveBeenCalled()

    drain.resolve(undefined)
    await firstDisposal
    expect(firstDisposalFinished).toBe(true)
    await vi.waitFor(() => {
      expect(
        secondLoader.createZookeeperSessionController
      ).toHaveBeenCalledOnce()
    })

    await secondRuntime.dispose()
  })

  it('drains an inherited session when disposed before activation', async () => {
    const { services } = createServices()
    const drain = Promise.withResolvers<undefined>()
    const firstLoader = createControllerLoader(() => drain.promise)
    const firstRuntime = createZookeeperRuntime(
      services,
      firstLoader.loadController
    )
    firstRuntime.start()

    await vi.waitFor(() => {
      expect(
        firstLoader.createZookeeperSessionController
      ).toHaveBeenCalledOnce()
    })
    const firstDisposal = firstRuntime.dispose()

    const secondLoader = createControllerLoader()
    const secondRuntime = createZookeeperRuntime(
      services,
      secondLoader.loadController
    )
    secondRuntime.start()
    await Promise.resolve()
    expect(secondLoader.loadController).not.toHaveBeenCalled()

    const secondDisposal = secondRuntime.dispose()
    let secondDisposalFinished = false
    void secondDisposal.then(() => {
      secondDisposalFinished = true
    })
    await Promise.resolve()
    expect(secondDisposalFinished).toBe(false)

    drain.resolve(undefined)
    await Promise.all([firstDisposal, secondDisposal])
    expect(secondDisposalFinished).toBe(true)
  })
})

it('reveals project chat, protects an unsent first draft and reports declined sends', async () => {
  await using registry = new Registry()
  const {
    prompts,
    open,
    controller,
    sendOrQueue,
    sessions,
    project,
    isLoggedIn,
  } = await homePromptFixture(registry)
  const opening = open()
  const layout = createArrangement({
    id: 'test',
    label: 'Test',
    defaultScope: 'project',
    defaultVersion: 1,
    layout: {
      kind: 'area',
      id: 'chat',
      scope: 'project',
      areaId: 'ttc',
      collapsed: true,
    },
  })
  registry.required(workspaceVisibilityService).attach(layout)
  const chat = () => prompts.forProject(opening)!
  expect(chat().ask('Help')?.message).toMatch(/Connect/)
  expect(layout.reveal.peek()?.placementId).toBe('chat')
  layout.set({
    kind: 'area',
    scope: 'project',
    areaId: 'files',
    id: 'files',
    collapsed: false,
  })
  expect(chat().reveal()).toBeUndefined()
  expect(layout.get()).toMatchObject({
    direction: 'horizontal',
    children: [{ areaId: 'files' }, { areaId: 'ttc' }],
  })
  const withChat = layout.get()
  expect(chat().reveal()).toBeUndefined()
  expect(layout.get()).toBe(withChat)
  const clearing = signal(false)
  const startConversation =
    vi.fn<ZookeeperSessionController['startConversation']>()
  const detach = prompts.attach(
    {
      ...controller,
      showManualConnect: signal(false),
      conversationLookupFailed: signal(false),
      isClearingChat: clearing,
      startConversation,
      queue: signal([]),
      actor: {
        getSnapshot: () => ({ context: {} }),
      } as ZookeeperSessionController['actor'],
    },
    opening,
    () => project.path + '/main.kcl'
  )
  const key = firstPromptKey(project.path)
  const draft = registry.required(composerDraftService).current.peek().get(key)
  const close = sessions.attachDialog()
  sessions.setActiveKey(key)
  draft.setText('unfinished')
  expect(chat().ask('Help')?.message).toMatch(/unsent/)
  const first = {
    text: 'Reconstruct',
    attachments: [new File(['part'], 'part.step')],
  }
  await expect(chat().startConversation(first)).rejects.toThrow(/unsent/)
  expect(startConversation).not.toHaveBeenCalled()
  expect(draft.text()).toBe('unfinished')
  draft.setText('')
  clearing.value = true
  expect(chat().ask('Help')?.message).toMatch(/Wait/)
  clearing.value = false
  isLoggedIn.value = false
  expect(chat().ask('Help')?.message).toMatch(/Connect/)
  isLoggedIn.value = true
  expect(sendOrQueue).not.toHaveBeenCalled()
  sendOrQueue.mockReturnValueOnce(false)
  expect(chat().ask('Help')?.message).toMatch(/Could not ask/)
  expect(chat().ask('Help')).toBeUndefined()
  const stale = chat()
  await stale.startConversation(first)
  expect(startConversation).toHaveBeenCalledExactlyOnceWith(first)
  detach()
  await expect(stale.startConversation(first)).rejects.toThrow(/Connect/)
  expect(startConversation).toHaveBeenCalledOnce()
  expect(stale.ask('Help')).toBeInstanceOf(Error)
  expect(sendOrQueue).toHaveBeenCalledTimes(2)
  close()
})

it('appends the selected file problems to the attached project draft without sending', async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  await using registry = new Registry()
  const { open, prompts, sessions, controller, project, sendOrQueue } =
    await homePromptFixture(registry)
  const opening = open()
  const path = project.path + '/main.kcl'
  const detach = prompts.attach(controller, opening, () => path)
  const key = firstPromptKey(project.path)
  sessions.setActiveKey(key)
  const draft = registry.required(composerDraftService).current.peek().get(key)
  draft.setText('Keep the dimensions')
  const area = registry
    .get(workspaceAreasFacet)
    .find((item) => item.id === 'ttc')
  if (area?.scope !== 'project' || !area.fixer?.text)
    throw new Error('Missing project fixer')
  const group = {
    editor: {
      src: signal(path),
      state: EditorState.create({ doc: 'abc\nbad' }),
    },
  } as EditorAreaGroup
  const request = {
    opening,
    group,
    signal: opening.signal,
    problems: [
      { severity: 'error' as const, from: 4, to: 7, message: 'Invalid size' },
      { severity: 'warning' as const, from: 1, to: 2, message: 'Unused' },
    ],
  }
  expect(area.fixer.text.available?.(opening, group)).toBe(true)
  expect(area.fixer.text.fix(request)).toBeUndefined()
  expect(draft.text()).toBe(
    'Keep the dimensions\n\nPlease fix these problems in main.kcl.\n- error at 2:1 - Invalid size\n- warning at 1:2 - Unused'
  )
  expect(
    area.fixer.text.fix({
      ...request,
      problems: [
        {
          ...request.problems[0],
          origin: {
            path: project.path + '/parts/broken.kcl',
            doc: EditorState.create({ doc: 'a\nb\ninvalid' }).doc,
            from: 5,
            to: 7,
          },
        },
      ],
    })
  ).toBeUndefined()
  expect(draft.text()).toContain('error at parts/broken.kcl:3:2 - Invalid size')
  expect(area.fixer.actionLabel).toBe('Ask Zookeeper')
  expect(area.fixer.binary?.available?.(opening)).toBe(true)
  const before = draft.text()
  const image = {
    path: project.path + '/parts/broken.png',
    message: 'PNG is incomplete.',
    severity: 'error' as const,
  }
  expect(area.fixer.binary?.fix(opening, image)).toBeUndefined()
  expect(draft.text()).toBe(
    before +
      '\n\nPlease investigate why parts/broken.png could not be decoded and suggest how to recover it. Preserve the original file.\n- error - PNG is incomplete.'
  )
  detach()
  expect(area.fixer.text.fix(request)).toBeInstanceOf(Error)
  expect(sendOrQueue).not.toHaveBeenCalled()
})
