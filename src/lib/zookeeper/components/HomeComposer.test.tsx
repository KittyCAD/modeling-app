import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react'
import { signal } from '@preact/signals-core'
import { afterEach, expect, it, vi } from 'vitest'
import { createNavigationService } from '@src/lib/navigation/registry/service'
import { createBrowserBoundary } from '@src/lib/navigation/boundary'
import { NavigationView } from '@src/lib/navigation/NavigationView'
import { testAddresses } from '@src/test-setup/scopeAddresses'
import { testLaunches } from '@src/test-setup/launch'
import { routerService } from '@src/lib/navigation/registry/contract'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { createWorkspaceTabs } from '@src/lib/workspaces/tabs'
import {
  createComposerSessions,
  homeComposerPrompts,
} from '@src/lib/zookeeper/registry/composer'
import { zookeeperQuickPromptService } from '@src/lib/zookeeper/registry/contract'
import { HomeComposer } from '@src/lib/zookeeper/components/HomeComposer'
import {
  createComposerDrafts,
  firstPromptKey,
} from '@src/lib/zookeeper/composerDrafts'
import { composerDraftService } from '@src/lib/zookeeper/registry/drafts'
import { useRecentChatNavigation } from '@src/lib/zookeeper/components/useRecentChatNavigation'
import { TestView, testNavigation } from '@src/test-setup/navigation'

const router = createNavigationService()
const tabs = { ...createWorkspaceTabs(), selection: signal(undefined) }
const sessions = createComposerSessions()
const drafts = { current: signal(createComposerDrafts().drafts) }
const openWithDraft = vi.fn(async () => true)
const create = vi.fn()
const registry = {
  optional(service: unknown) {
    if (service === routerService) return router
    if (service === workspaceTabsService) return tabs
    if (service === homeComposerPrompts) return sessions
    if (service === composerDraftService) return drafts
    if (service === zookeeperQuickPromptService) return { openWithDraft }
  },
  required(service: unknown) {
    return this.optional(service)
  },
}
vi.mock('@src/lib/boot', () => ({
  useApp: () => ({
    registry,
    auth: {
      token: signal('test'),
      user: signal(undefined),
      isLoggedIn: signal(true),
    },
    getCreateProjectLibraryTargets: () => [{}],
    settings: {
      current: signal({
        app: { zookeeperMode: {} },
        modeling: { defaultUnit: { getFallback: () => 'mm' } },
      }),
    },
    commands: {
      actor: {
        getSnapshot: () => ({ matches: () => true }),
        subscribe: vi.fn(),
      },
      send: vi.fn(),
    },
  }),
}))
vi.mock('@src/lib/homeProjects/createProject', () => ({
  createProjectForm: ({
    onSubmit,
  }: {
    onSubmit: (details: { name: string }) => void
  }) => onSubmit({ name: 'Gear' }),
  createProjectInLibrary: () => create(),
}))
vi.mock('@src/lib/zookeeper/components/ProjectChat', () => ({
  ProjectChatArea: () => null,
  loadProjectChat: async () => {},
}))
vi.mock('@src/lib/zookeeper/components/ZookeeperConversationWelcome', () => ({
  ZookeeperGreeting: () => null,
  ZookeeperAnnouncements: () => null,
}))
vi.mock('@src/lib/zookeeper/components/ZookeeperConversation', () => ({
  ZookeeperConversationInput: ({
    onProcess,
  }: {
    onProcess: (
      text: string,
      mode: undefined,
      files: File[]
    ) => Promise<boolean>
  }) => (
    <button onClick={() => void onProcess('Make a gear', undefined, [])}>
      Send
    </button>
  ),
}))

afterEach(() => {
  cleanup()
  sessions.reset()
  drafts.current.value = createComposerDrafts().drafts
  vi.clearAllMocks()
})

it.each(['Back', 'Send'])(
  'honors the newer %s during a slow Home submission and navigation',
  async (latest) => {
    const creation = Promise.withResolvers<unknown>()
    create.mockReturnValueOnce(creation.promise)
    const load = Promise.withResolvers<undefined>()
    const loading = vi.fn(() => load.promise)
    history.replaceState(null, '', '/home')
    const boundary = createBrowserBoundary(
      [{ path: '/home' }, { path: '/local/*', loader: loading }],
      window,
      false,
      signal([]),
      testAddresses,
      signal(testLaunches)
    )
    const stop = boundary.start(
      router,
      () => undefined,
      () => tabs.beginVisit()
    )
    try {
      loading.mockResolvedValueOnce(undefined)
      await router.navigate('/local/%2FPlate')
      const previous = history.state
      await router.navigate('/home')
      render(
        <NavigationView
          navigation={boundary.navigation}
          layout={() => <HomeComposer />}
        />
      )
      const goBack = () =>
        window.dispatchEvent(new PopStateEvent('popstate', { state: previous }))
      if (latest === 'Send') goBack()
      fireEvent.click(screen.getByText('Send'))
      await waitFor(() => expect(create).toHaveBeenCalledOnce())
      if (latest === 'Back') goBack()
      expect(loading).toHaveBeenCalledTimes(2)
      if (latest === 'Send') await act(async () => load.resolve(undefined))
      await act(async () => {
        creation.resolve({
          path: '/Gear',
          default_file: '/Gear/main.kcl',
          address: { type: 'local', path: '/Gear' },
        })
      })
      if (latest === 'Send') {
        expect(openWithDraft).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({ text: 'Make a gear', projectPath: '/Gear' })
        )
        expect(boundary.navigation.presentation.peek()?.entry.pathname).toBe(
          '/home'
        )
        return
      }
      expect(openWithDraft).not.toHaveBeenCalled()
      await act(async () => load.resolve(undefined))
      expect(boundary.navigation.presentation.peek()?.entry.pathname).toBe(
        '/local/%2FPlate'
      )
    } finally {
      load.resolve(undefined)
      stop()
      history.replaceState(null, '', '/')
    }
  }
)

it.each([
  'project first',
  'chat first',
  'return during creation',
  'different draft',
  'different account',
  'no switch',
  'failed chat',
  'failed after creation',
  'failed during open',
  'canceled during open',
])(
  'respects a newer saved chat while creating a Home project (%s)',
  async (order) => {
    const creation = Promise.withResolvers<unknown>()
    create.mockReturnValueOnce(creation.promise)
    const load = Promise.withResolvers<undefined>()
    const loading = vi.fn(() => load.promise)
    const visit = testNavigation(
      [{ path: '/home' }, { path: '/local/*', loader: loading }],
      {
        initialEntries: ['/home'],
      }
    )
    try {
      const home = (visible: boolean) => (
        <TestView router={visit} service={router}>
          {visible && <HomeComposer />}
        </TestView>
      )
      const draft = drafts.current.peek().get(firstPromptKey())
      draft.setText('Make a gear')
      const view = render(home(true))
      const { result } = renderHook(useRecentChatNavigation)
      const duringOpen = order.endsWith('during open')
      const opening = Promise.withResolvers<boolean>()
      if (duringOpen) openWithDraft.mockReturnValueOnce(opening.promise)
      const project = {
        path: '/Gear',
        name: 'Gear',
        title: 'Pinion gear',
        default_file: '/Gear/main.kcl',
        address: { type: 'local', path: '/Gear' },
      }
      fireEvent.click(screen.getByText('Send'))
      await waitFor(() => expect(create).toHaveBeenCalledOnce())
      if (duringOpen) {
        await act(async () => creation.resolve(project))
        expect(openWithDraft).toHaveBeenCalledOnce()
      }
      const saved =
        order === 'no switch'
          ? undefined
          : result.current.openChat(
              {
                id: 'plate',
                name: 'Plate',
                source: 'local',
                status: 'local',
                localProjectPath: '/Plate',
                readWriteAccess: true,
              },
              'holes'
            )
      if (saved) expect(loading).toHaveBeenCalledOnce()
      if (duringOpen) {
        await act(async () => opening.resolve(false))
        if (order === 'canceled during open') {
          router.cancelPending()
          load.resolve(undefined)
        } else load.reject(new Error('Plate is unavailable'))
        expect(await saved).toBe(false)
        expect(screen.getByRole('alert')).toHaveTextContent(
          'Created Pinion gear. Open it from Projects to send your prompt.'
        )
        return
      }
      if (order === 'failed chat') {
        load.reject(new Error('Plate is unavailable'))
        expect(await saved).toBe(false)
      }
      if (
        order === 'chat first' ||
        order === 'return during creation' ||
        order.startsWith('different')
      ) {
        load.resolve(undefined)
        expect(await saved).toBe(true)
        view.rerender(home(false))
        const returnHome = async () => {
          await act(async () => {
            await router.navigate('/home')
          })
          sessions.startHomeChat()
          view.rerender(home(true))
        }
        if (order === 'return during creation') {
          await returnHome()
          expect(screen.getByRole('status')).toHaveTextContent(
            'Creating project'
          )
          fireEvent.click(screen.getByText('Send'))
          expect(create).toHaveBeenCalledOnce()
        }
        if (order === 'different draft') draft.setText('Make a bracket')
        if (order === 'different account')
          drafts.current.value = createComposerDrafts().drafts
        await act(async () => creation.resolve(project))
        if (order !== 'return during creation') await returnHome()
        expect(openWithDraft).not.toHaveBeenCalled()
        if (!order.startsWith('different')) {
          expect(draft.text()).toBe('Make a gear')
          expect(screen.getByRole('alert')).toHaveTextContent(
            'Created Pinion gear. Open it from Projects to send your prompt.'
          )
          act(() => draft.setText('Make a bracket'))
        }
        expect(screen.queryByRole('alert')).toBeNull()
        return
      }
      await act(async () => creation.resolve(project))
      if (!saved) {
        expect(openWithDraft).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({ text: 'Make a gear', projectPath: '/Gear' })
        )
        return
      }
      expect(openWithDraft).not.toHaveBeenCalled()
      if (order.startsWith('failed')) {
        if (order === 'failed after creation') {
          load.reject(new Error('Plate is unavailable'))
          expect(await saved).toBe(false)
        }
        expect(screen.getByRole('alert')).toHaveTextContent(
          'Created Pinion gear. Open it from Projects to send your prompt.'
        )
        return
      }
      load.resolve(undefined)
      expect(await saved).toBe(true)
      expect(sessions.selection.peek()?.conversationId).toBe('holes')
    } finally {
      load.resolve(undefined)
      visit.dispose()
    }
  }
)
