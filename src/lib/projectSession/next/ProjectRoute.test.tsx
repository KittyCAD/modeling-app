import { stepConversion } from '@src/lib/zookeeper/registry/stepConversion'
import { zookeeperQuickPromptService } from '@src/lib/zookeeper/registry/contract'
import { projectExplorerRowContextMenuItemsFacet } from '@src/registry/contracts/projectExplorer'
import { projectPaneData } from '@src/lib/projectSession/next/projectPaneData'
import { runCommand } from '@src/lib/commands/operation'
import { diagnosticCount } from '@codemirror/lint'
import { useMemo } from 'react'
import { projectWorkspaceController } from '@src/lib/projectSession/next/projectWorkspaceController'
import type { LoadInput } from '@src/lib/navigation/navigation'
import { projectScope } from '@src/lib/projectSession/registry/projectScope'
import type { ProjectAddress } from '@src/lib/projectSession/address'
import type { Entry, Navigate } from '@src/lib/navigation/entry'
import { selectionEntry } from '@src/lib/navigation/selection'
import { useNavigation } from '@src/lib/navigation/NavigationView'
import {
  TestNavigation,
  TestView,
  testNavigation,
} from '@src/test-setup/navigation'
import {
  chatDestination,
  homeTabId,
} from '@src/lib/zookeeper/registry/chatNavigation'
import { projectConnectionsService } from '@src/lib/zookeeper/registry/contract'
import { createProjectConnections } from '@src/lib/zookeeper/registry/projectConnections'
import { ProjectWriteLocks } from '@src/lib/zookeeper/projectWriteLocks'
import { useRecentChatNavigation } from '@src/lib/zookeeper/components/useRecentChatNavigation'
import { HomeProjectPicker } from '@src/lib/zookeeper/components/HomeProjectPicker'
import { useComposerDraft } from '@src/lib/zookeeper/components/composerDraft'
import { firstPromptKey } from '@src/lib/zookeeper/composerDrafts'
import {
  composerDrafts,
  composerDraftService,
} from '@src/lib/zookeeper/registry/drafts'
import { homeProjectEntriesFacet } from '@src/registry/contracts/homeProjects'
import {
  createComposerSessions,
  homeComposerPrompts,
} from '@src/lib/zookeeper/registry/composer'
import { homeComposerArea } from '@src/lib/zookeeper/registry/area'
import type { ZookeeperSessionController } from '@src/lib/zookeeper/registry/controller'
import { useProjectNativeMenu } from '@src/lib/projectSession/next/useProjectNativeMenu'
import toast from 'react-hot-toast'
import { modelingPreview } from '@src/lib/kcl/modeling/preview'
import { modelingTestContext } from '@src/lib/kcl/modeling/testContext'
import { modelingViewContextsService } from '@src/lib/kcl/registry/contract'
import { createModelingSourceNavigation } from '@src/lib/kcl/modeling/revealSource'
import { MAX_EDITOR_TEXT_FILE_BYTES } from '@src/lib/constants'
import {
  provideWasmPromise,
  wasmPromiseFacet,
} from '@src/registry/contracts/wasm'
import type {
  ProjectStorage,
  ProjectWriteAvailability,
} from '@src/lib/projectSession/storage'
import { projectStorageProvidersFacet } from '@src/lib/projectSession/storage'
import { librarySearch } from '@src/lib/home/librarySearch'
import homeAreas from '@src/lib/home/registry'
import viewer from '@src/lib/viewer/registry'
import { createCloudProjectsServices } from '@src/lib/cloudProjects/service'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import noopfs from '@src/lib/fs-zds/noopfs'
import manufacture from '@src/lib/manufacturing/registry'
import type { FactoryDraft } from '@src/lib/manufacturing/draft'
import { factoryService } from '@src/lib/manufacturing/registry/contract'
import { area, libraryView } from '@src/lib/workspaces/presets'
import * as tabTransition from '@src/lib/workspaces/tabTransition'
import { createArrangement, leaves } from '@src/lib/workspaces/layout'
import { changeType, removeArea } from '@src/lib/workspaces/layoutEdits'
import ModalContainer from 'react-modal-promise'
import userEvent from '@testing-library/user-event'
import {
  isDesignDraft,
  newWorkspaceTabHistory,
  selectedTab,
  workspaceTabHistory,
} from '@src/lib/workspaces/tabs'
import {
  mkdir,
  mkdtemp,
  readFile as readDisk,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { FILE_EXPLORER_DRAG_TYPE } from '@src/components/Explorer/utils'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { CodeMirrorView } from '@src/lib/editors/CodeMirrorView'
import { pendingFileOpen } from '@src/lib/projectSession/next/pendingFileOpen'
import { createProjectPaneFiles } from '@src/lib/projectSession/next/ProjectFilesPane'
import { WorkspaceSettings } from '@src/lib/workspaces/WorkspaceSettings'
import {
  type CommandSystemService,
  commandSystemService,
  commandsFacet,
} from '@src/registry/contracts/commands'
import {
  keymapFacet,
  matchKeymapKeystrokes,
} from '@src/registry/contracts/keymap'
import designAreas from '@src/lib/designAreas/registry'
import { Setting } from '@src/lib/settings/Setting'
import type { ProjectLibrarySetting } from '@src/lib/projectLibraries'
import apiAreas from '@src/lib/apiAccount/registry'
import projectExplorer from '@src/lib/projectExplorer/registry'
import versionControl from '@src/lib/versionControl/registry'
import { withSiteBaseURL } from '@src/lib/withBaseURL'
import workspaces, { presets } from '@src/lib/workspaces/registry'
import {
  navigationFacet,
  type AreaContribution,
  workspaceAreasFacet,
  workspaceDefinitionsFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import { workspaceSettings } from '@src/lib/workspaces/registry/settings'
import { settingsService } from '@src/registry/contracts/settings'
import { createTestSettings } from '@src/lib/kcl/testFixtures'
import { workspaceShellInputs } from '@src/lib/workspaces/registry/shellInputs'
import { AppHeader } from '@src/lib/appHeader/AppHeader'
import { workspaceHeaderItems } from '@src/lib/appHeader/registry/workspaceHeaderItems'
import { createProjectOperations } from '@src/lib/projectSession/projectOperations'
import {
  fileOperationsService,
  projectOperationsService,
} from '@src/registry/contracts/fileOperations'
import { createNavigationService } from '@src/lib/navigation/registry/service'
import { routerService } from '@src/lib/navigation/registry/contract'
import {
  type ProjectMenuItem,
  projectMenuItemsFacet,
} from '@src/lib/projectSession/next/projectMenu'
import { statusBarGlobalItemsFacet } from '@src/lib/statusBar/registry/contract'
import { buildDialogReturnUrl } from '@src/lib/navigation/paths'
import { registerScope } from '@src/lib/workspaces/registry/tabScopes'
import { globalScope } from '@src/lib/workspaces/registry/globalScope'
import { createWorkspaceRoutes } from '@src/lib/workspaces/routes'
import { codeSurface, requireSuccess } from '@src/lib/editors/testViews'
import accountMenu from '@src/lib/auth/registry/accountMenu'
import appLogoExtension from '@src/lib/appLogo/registry'
import {
  autoUpdateDownloadProgressSignal,
  autoUpdateReadySignal,
} from '@src/lib/autoUpdate'
import * as desktop from '@src/lib/isDesktop'
import { computed, signal } from '@preact/signals-core'
import { contribute, factory, provide, Registry, slot } from 'plankton'
import editorsExtension from '@src/lib/editors/registry'
import editorProblems from '@src/lib/editorProblems/registry'
import executorsExtension from '@src/lib/executors/registry'
import markdownExtension from '@src/lib/markdown/registry'
import {
  type EditorAreaHost,
  editorsService,
} from '@src/lib/editors/registry/contract'
import fsZds, { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import {
  type AuthRegistryService,
  authService,
} from '@src/lib/auth/registry/contract'
import { createProjectSessionExtension } from '@src/lib/projectSession/registry'
import type { Project } from '@src/lib/projectSession/next/types'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { projectHistoryService } from '@src/lib/projectSession/next/history'
import { createEditorSave } from '@src/lib/save/save'
import { saveExtension } from '@src/lib/save/registry'
import {
  editorOnSaveFacet,
  editorSaveService,
} from '@src/lib/save/registry/contract'
import { WorkspaceRoute } from '@src/lib/workspaces/WorkspaceRoute'
import { getProjectContents } from '@src/lib/projectSession/next/utils'
import { WorkspaceShell } from '@src/lib/workspaces/WorkspaceShell'
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import imageExtension from '@src/lib/image/registry'
import {
  openProjectRouteEditor,
  projectRouteFile,
} from '@src/lib/projectSession/next/routeEditor'
import step from '@src/lib/step/registry'
import { sceneSourcesFacet } from '@src/lib/viewer/registry/contract'
import { withScenePreview } from '@src/lib/viewer/registry/inspection'
import { resolveNavigation } from '@src/lib/workspaces/navigation'
import { observe } from '@src/registry/inputs'

const registry = vi.hoisted(() => ({
  get: vi.fn(),
  required: vi.fn(),
  optional: vi.fn(),
  observe: vi.fn(),
}))
const commands = vi.hoisted(() => ({
  send: vi.fn<CommandSystemService['send']>(),
}))
vi.mock('@src/lib/kcl/registry/scene', () => ({
  sceneFactory: factory({
    create: () => ({
      exports: ({ onDispose }: EditorAreaHost) => {
        const view = modelingTestContext()
        onDispose(view.dispose)
        return view.context
      },
    }),
  }),
}))
// "Next"-era panes can access ordinary editor views, but no modeling singleton.
vi.mock('@src/lib/boot', () => ({
  useApp: () => ({
    registry,
    commands,
  }),
}))
vi.mock('@src/lib/navigation/useLaunchEffects', () => ({
  useLaunchEffects: () => {},
}))
vi.mock('@src/components/CommandBar/CommandBar', () => ({
  CommandBar: () => null,
}))
vi.mock('@src/lib/zookeeper/components/HomeComposer', () => ({
  HomeComposer: () => <textarea aria-label="Ask Zookeeper" />,
}))
vi.mock('@src/lib/settings/ProjectSettings', () => ({
  ProjectSettings: SettingsDialog,
}))
function SettingsDialog() {
  const { navigate } = useNavigation()
  const location = useNavigation().entry
  return (
    <section role="dialog" aria-label="Settings">
      <button
        onClick={() =>
          void navigate(
            buildDialogReturnUrl(location.pathname, 'settings', location.search)
          )
        }
      >
        Close settings
      </button>
    </section>
  )
}
function createSession(
  title: string,
  children: Project['contents']['children'] = []
): OpenProjectSession {
  return {
    signal: new AbortController().signal,
    project: signal({
      contents: {
        name: title,
        path: `/projects/${title}`,
        children,
      },
      metadata: {
        title,
        readWriteAccess: false,
      },
    }),
    files: { readBytes: vi.fn(), read: vi.fn(), write: vi.fn() },
  }
}
function ProjectShell({
  inputs,
  session,
}: {
  inputs: ReturnType<typeof workspaceShellInputs>
  session: OpenProjectSession
}) {
  const controller = useMemo(
    () => projectWorkspaceController(inputs, session),
    [inputs, session]
  )
  return <WorkspaceShell inputs={inputs} controller={controller} />
}

describe('project screen', () => {
  const inputs = () => workspaceShellInputs(services)
  let services: Registry
  const openProject = (
    title: string,
    files?: Project['contents']['children']
  ) =>
    services
      .required(projectSessionService)
      .openProject(createSession(title, files).project.value)
  async function loadRouteEditor(
    session: OpenProjectSession,
    input: LoadInput
  ) {
    const { target } = resolveNavigation(
      input.url,
      services.get(navigationFacet)
    )
    const file = requireSuccess(
      projectRouteFile(target, session.project.peek())
    )
    if (file) {
      requireSuccess(
        await openProjectRouteEditor(
          { registry: services },
          session,
          file,
          input.signal,
          operations
        )
      )
    }
    return session
  }
  let tabRegistration: ReturnType<typeof slot>
  let operations: typeof testFileOperations
  let fileInputs: ReturnType<typeof slot>
  let menuEntries: ReturnType<typeof slot>
  const readFile = vi.fn(
    async (_src: string): Promise<Uint8Array> =>
      new TextEncoder().encode('loaded contents')
  )
  beforeAll(async () => {
    await moduleFsViaModuleImport({
      type: StorageName.NodeFS,
      options: {},
    })
  })
  const signedIn = signal(false)
  beforeEach(async () => {
    signedIn.value = false
    vi.clearAllMocks()
    services = new Registry()
    tabRegistration = slot([workspaces])
    fileInputs = slot([])
    menuEntries = slot([])
    await services.configure([
      contribute(workspaceAreasFacet, () => ({
        id: 'zookeeper.recent',
        label: 'Recent Chats',
        scope: 'global' as const,
        icon: 'sidebarRight' as const,
        Component: () => <p>Saved conversations</p>,
      })),
      menuEntries,
      fileInputs,
      projectExplorer,
      tabRegistration,
      homeAreas,
      contribute(workspaceAreasFacet, () => homeComposerArea),
      apiAreas,
      editorsExtension,
      accountMenu,
      appLogoExtension,
      contribute(statusBarGlobalItemsFacet, () => ({
        id: 'legacy-scene',
        element: 'text' as const,
        label: 'Legacy scene control',
        scopes: ['file'],
      })),
      markdownExtension,
      provide(settingsService, createTestSettings()),
      provide(
        commandSystemService,
        commands as unknown as CommandSystemService
      ),
      provide(routerService, createNavigationService()),
      provide(authService, {
        user: computed(() => (signedIn.value ? { id: 'test' } : undefined)),
        token: signal('test'),
        useUser: () => undefined,
        hasMultipleSignedInEnvironments: async () => false,
        isLoggedIn: signedIn,
        send: vi.fn(),
      } as unknown as AuthRegistryService),
      provide(
        projectOperationsService,
        createProjectOperations({
          operations: testFileOperations,
          wasm: () => new Promise(() => {}),
        })
      ),
      createProjectSessionExtension(
        factory({
          create: () => {
            operations = { ...testFileOperations, readFile }
            return {
              exports: { operations },
              items: [provide(fileOperationsService, operations)],
            }
          },
        })
      ),
    ])
    registry.get.mockImplementation((facet) => services.get(facet))
    registry.required.mockImplementation((service) =>
      services.required(service)
    )
    registry.observe.mockImplementation((facet) => services.observe(facet))
    registry.optional.mockImplementation((service) =>
      services.optional(service)
    )
  })
  afterEach(async () => {
    cleanup()
    localStorage.removeItem('zds.workspace.code')
    for (const key of Object.keys(localStorage))
      if (key.endsWith('.test.skipStepConversionWarning'))
        localStorage.removeItem(key)
    autoUpdateDownloadProgressSignal.value = null
    autoUpdateReadySignal.value = null
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    await services.dispose()
    // Area choices and collapsed panels persist across remounts within each test.
    for (const key of Object.keys(window.localStorage)) {
      if (key.startsWith('zds.workspace.')) window.localStorage.removeItem(key)
    }
  })
  it.each([
    '/project/cloud-id',
    '/local/%2Fprojects%2FBracket',
    '/project/cloud-id?pool=existing',
    '/local/%2Fprojects%2FBracket?pool=existing',
  ])(
    'keeps the project, editor, and history when settings opens from the account menu in %s',
    async (path) => {
      const initial = new URL(path, 'https://app.zoo.dev')
      const projects = services.required(projectSessionService)
      const project = createSession('Bracket').project.value
      if (initial.pathname.startsWith('/project/')) {
        project.storage = { type: 'cloud', projectId: 'cloud-id' }
      }
      const loader = vi.fn(() => projects.openProject(project, { reuse: true }))
      initial.searchParams.set('workspace', 'project')
      const router = testNavigation(
        [
          ...createWorkspaceRoutes({
            inputs: inputs(),
          }),
          {
            path: '/home/settings',
            loader: () => {
              projects.closeProject()
            },
            element: <p>Home settings</p>,
          },
        ],
        { loadProject: loader, initialEntries: [path] }
      )
      render(
        <TestView service={services.required(routerService)} router={router} />
      )
      await screen.findByTestId('user-sidebar-toggle')
      await vi.waitFor(() => expect(router.entry.search).toBe(initial.search))
      const callsBeforeDialogs = loader.mock.calls.length
      const opening = projects.currentSession.value
      const editors = services.required(editorsService)
      const editor = requireSuccess(editors.openEditor(undefined, 'original'))
      editor.dispatch({ changes: { from: 0, to: 8, insert: 'unsaved' } })
      const view = codeSurface(editors, editor)
      const destroy = vi.spyOn(view, 'destroy')
      try {
        for (const [item, tab] of [
          ['User settings', 'user'],
          ['Keyboard shortcuts', 'keybindings'],
        ] as const) {
          fireEvent.click(screen.getByTestId('user-sidebar-toggle'))
          fireEvent.click(
            screen.getByRole('button', { name: new RegExp(item) })
          )
          expect(
            await screen.findByRole('dialog', { name: 'Settings' })
          ).toBeVisible()
          expect(router.entry.pathname).toBe(initial.pathname)
          expect(new URLSearchParams(router.entry.search).get('pool')).toBe(
            initial.searchParams.get('pool')
          )
          expect(new URLSearchParams(router.entry.search).get('settings')).toBe(
            tab
          )
          expect(projects.currentSession.value).toBe(opening)
          expect(opening?.signal.aborted).toBe(false)
          fireEvent.click(
            screen.getByRole('button', { name: 'Close settings' })
          )
          await vi.waitFor(() =>
            expect(router.entry.pathname + router.entry.search).toBe(
              initial.pathname + initial.search
            )
          )
        }
        expect(loader).toHaveBeenCalledTimes(callsBeforeDialogs)
        expect(destroy).not.toHaveBeenCalled()
        expect(editor.contents.value).toBe('unsaved')
        expect(editor.undo()).toBe(true)
        expect(editor.contents.value).toBe('original')
      } finally {
        router.dispose()
      }
    }
  )
  it.each(['/local/%2Fprojects%2FBracket', '/project/cloud-id'])(
    'opens project settings within %s and preserves routing options',
    async (path) => {
      const navigation = services.required(routerService)
      const navigate = vi.fn()
      navigation.connect(navigate)
      navigation.commit({
        pathname: path,
        search: '?pool=existing',
        hash: '',
        state: null,
        key: 'menu',
      })
      render(
        <TestNavigation>
          <ProjectShell inputs={inputs()} session={openProject('Bracket')} />
        </TestNavigation>
      )
      const projectName = await screen.findByTestId('app-header-project-name')
      if (projectName.closest('a')) fireEvent.contextMenu(projectName)
      else fireEvent.click(projectName)
      fireEvent.click(
        await screen.findByRole('button', { name: 'Project settings' })
      )
      expect(navigate).toHaveBeenCalledWith(
        path + '?pool=existing&settings=project',
        expect.objectContaining({ replace: false })
      )
      expect(screen.queryByTestId('project-tab-menu')).not.toBeInTheDocument()
      expect(
        screen.queryByTestId('project-sidebar-menu')
      ).not.toBeInTheDocument()
    }
  )
  it('omits hidden contributions before deciding which menu groups need separators', async () => {
    const visible = signal(false)
    await services.replace(menuEntries, [
      contribute(
        projectMenuItemsFacet,
        (): ProjectMenuItem => ({
          id: 'project.restricted',
          group: 'project',
          isVisible: () => visible.value,
          Component: ({ className, close }) => (
            <li>
              <button className={className} onClick={close}>
                Restricted action
              </button>
            </li>
          ),
        })
      ),
    ])
    render(
      <TestNavigation>
        <ProjectShell inputs={inputs()} session={openProject('Bracket')} />
      </TestNavigation>
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Bracket' }))
    const menu = within(screen.getByTestId('project-sidebar-menu'))
    expect(
      menu.queryByRole('button', { name: 'Restricted action' })
    ).not.toBeInTheDocument()
    expect(menu.getAllByRole('separator')).toHaveLength(2)
    act(() => {
      visible.value = true
    })
    expect(
      menu.getByRole('button', { name: 'Restricted action' })
    ).toBeVisible()
    expect(menu.getAllByRole('separator')).toHaveLength(3)
    fireEvent.click(menu.getByRole('button', { name: 'Restricted action' }))
    expect(screen.queryByTestId('project-sidebar-menu')).not.toBeInTheDocument()
  })
  it('keeps the project menu out of a header outside the project view', () => {
    openProject('Bracket')
    render(
      <TestNavigation>
        <AppHeader items={workspaceHeaderItems(services)} />
      </TestNavigation>
    )

    expect(screen.getByRole('link', { name: 'Projects' })).toBeVisible()
    expect(
      screen.queryByRole('button', { name: 'Bracket' })
    ).not.toBeInTheDocument()
  })
  it('keeps a retired shell from showing another project’s menu', async () => {
    const session = openProject('First')
    render(
      <TestNavigation>
        <ProjectShell inputs={inputs()} session={session} />
      </TestNavigation>
    )
    expect(await screen.findByRole('button', { name: 'First' })).toBeVisible()
    act(() => {
      openProject('Second')
    })
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'First' })
      ).not.toBeInTheDocument()
    )
    expect(
      screen.queryByRole('button', { name: 'Second' })
    ).not.toBeInTheDocument()
  })
  it('opens the project and account menus without a legacy modeling context', async () => {
    render(
      <TestNavigation>
        <ProjectShell inputs={inputs()} session={openProject('Bracket')} />
      </TestNavigation>
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Bracket' }))
    const menu = within(screen.getByTestId('project-sidebar-menu'))
    expect(menu.getAllByRole('separator')).toHaveLength(2)
    expect(menu.getByRole('link', { name: 'Go to Home' })).toHaveAttribute(
      'href',
      '/'
    )
    expect(
      menu.queryByRole('button', { name: 'Open editor' })
    ).not.toBeInTheDocument()
    fireEvent.click(await screen.findByRole('button', { name: 'Bracket' }))
    expect(screen.queryByTestId('project-sidebar-menu')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('user-sidebar-toggle'))
    expect(
      screen.getByRole('button', { name: /User settings/ })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /Manage Zoo account/ })
    ).toBeInTheDocument()
  })
  it('offers the environment and endpoint commands from the account menu', () => {
    vi.stubEnv('VITE_ZOO_BASE_DOMAIN', 'zoo.dev')
    vi.stubEnv('VITE_KITTYCAD_WEBSOCKET_URL', 'wss://engine.example.test')
    vi.stubEnv('VITE_ZOOKEEPER_WEBSOCKET_URL', 'wss://chat.example.test')
    try {
      render(
        <TestNavigation>
          <ProjectShell inputs={inputs()} session={openProject('Bracket')} />
        </TestNavigation>
      )
      fireEvent.click(screen.getByTestId('user-sidebar-toggle'))
      const account = within(screen.getByTestId('user-dropdown'))
      fireEvent.click(account.getByTestId('account-environment'))
      fireEvent.click(
        within(account.getByTestId('environment')).getByRole('button')
      )
      expect(commands.send).toHaveBeenLastCalledWith({
        type: 'Find and select command',
        data: {
          groupId: 'application',
          name: 'switch-environments',
          argDefaultValues: { environment: 'zoo.dev' },
        },
      })
      for (const [label, name, url] of [
        ['Engine', 'override-engine', 'wss://engine.example.test'],
        ['Zookeeper', 'override-zookeeper', 'wss://chat.example.test'],
      ]) {
        const row = account.getByText(label).closest('li')
        if (!row) throw new Error('Missing endpoint row')
        fireEvent.click(within(row).getByRole('button'))
        expect(commands.send).toHaveBeenLastCalledWith({
          type: 'Find and select command',
          data: { groupId: 'application', name, argDefaultValues: { url } },
        })
      }
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('shows update progress and offers a restart when the desktop update is ready', async () => {
    vi.spyOn(desktop, 'isDesktop').mockReturnValue(true)
    const original = window.electron
    const appRestart = vi.fn()
    window.electron = {
      os: { isMac: true },
      createEditorPageMenu: vi.fn(async () => {}),
      menuOn: () => () => {},
      appRestart,
    } as unknown as Window['electron']
    try {
      render(
        <TestNavigation>
          <ProjectShell inputs={inputs()} session={createSession('Bracket')} />
        </TestNavigation>
      )
      expect(
        screen.queryByRole('button', { name: /Restart to update/ })
      ).not.toBeInTheDocument()
      act(() => {
        autoUpdateDownloadProgressSignal.value = {
          bytesPerSecond: 1024,
          delta: 512,
          percent: 50,
          total: 2048,
          transferred: 1024,
        }
      })
      expect(await screen.findByText('Update 50%')).toBeInTheDocument()
      act(() => {
        autoUpdateReadySignal.value = { version: '1.2.3' }
      })
      expect(screen.queryByText('Update 50%')).not.toBeInTheDocument()
      fireEvent.click(
        await screen.findByRole('button', {
          name: 'Restart to update to v1.2.3',
        })
      )
      expect(appRestart).toHaveBeenCalledOnce()
    } finally {
      window.electron = original
    }
  })
  async function setupStepConversion(readWriteAccess = true) {
    signedIn.value = true
    const user = userEvent.setup()
    const menuOn = vi.fn<NonNullable<Window['electron']>['menuOn']>(
      () => () => {}
    )
    const readStep = vi.fn(async (_path: string) =>
      new TextEncoder().encode('STEP data')
    )
    const open = vi.fn(async () => ({
      canceled: false,
      filePaths: ['/parts/plate.stp'],
    }))
    const openExternal = vi.fn(async () => {})
    vi.stubGlobal('electron', {
      menuOn,
      path: { basename },
      open,
      openExternal,
      readFile: readStep,
    })
    const startConversation =
      vi.fn<ZookeeperSessionController['startConversation']>()
    const prompts = provide(zookeeperQuickPromptService, {
      forProject: () => ({
        reveal: vi.fn(),
        ask: vi.fn(),
        visible: false,
        startConversation,
      }),
      openWithPrompt: vi.fn(),
      openWithDraft: vi.fn(),
      attach: vi.fn(),
    })
    await services.replace(menuEntries, [stepConversion, prompts])
    const shell = inputs()
    const project = createSession('Bracket').project.value
    const session = services.required(projectSessionService).openProject({
      ...project,
      metadata: { ...project.metadata, readWriteAccess },
    })
    const { unmount } = renderHook(() =>
      useProjectNativeMenu(shell, session, undefined)
    )
    render(<ModalContainer enterTimeout={0} exitTimeout={0} />)
    const plan = (name: string) => {
      vi.stubGlobal('fetch', async (url: string) => {
        if (new URL(url).pathname !== '/user/payment/subscriptions')
          throw new Error(`Unexpected request to ${url}`)
        return Response.json({ modeling_app: { name } })
      })
    }
    const convert = async (name = 'enterprise-free') => {
      plan(name)
      await act(async () =>
        menuOn.mock.calls[0][0]({ menuLabel: 'File.Convert' })
      )
    }
    return {
      user,
      convert,
      plan,
      session,
      rowItem: services
        .get(projectExplorerRowContextMenuItemsFacet)
        .find((item) => item.id === 'zookeeper.convert-step'),
      unmount,
      open,
      openExternal,
      readStep,
      startConversation,
    }
  }
  it('offers Convert to KCL in Commands on web and sends one confirmed STEP to this project', async () => {
    const { plan, user, unmount, startConversation, readStep } =
      await setupStepConversion()
    vi.stubGlobal('electron', undefined)
    const picked = vi
      .spyOn(HTMLInputElement.prototype, 'click')
      .mockImplementation(() => {})
    const added = services
      .get(commandsFacet)
      .filter((command) => command.name === 'Convert to KCL')
    expect(added).toHaveLength(1)
    const choose = async (index: number, tier: string) => {
      plan(tier)
      await runCommand(added[0])
      const input = picked.mock.contexts[index]
      if (!(input instanceof HTMLInputElement))
        throw new Error('Missing file picker')
      expect(input.type).toBe('file')
      expect(input.accept).toBe('.step,.stp')
      expect(input.multiple).toBe(false)
      await act(async () => {
        fireEvent.change(input, {
          target: { files: [new File(['STEP data'], 'plate.STEP')] },
        })
      })
    }
    await choose(0, 'free')
    expect(await screen.findByRole('dialog')).toHaveTextContent(
      'Upgrade to convert STEP files to KCL'
    )
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await choose(1, 'pro')
    await user.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(startConversation).not.toHaveBeenCalled()
    await choose(2, 'pro')
    await user.click(await screen.findByRole('button', { name: 'Continue' }))
    expect(readStep).not.toHaveBeenCalled()
    expect(startConversation).toHaveBeenCalledOnce()
    const file = startConversation.mock.calls[0][0]?.attachments[0]
    expect(file?.name).toBe('plate.STEP')
    expect(file?.type).toBe('model/step')
    expect(await file?.text()).toBe('STEP data')
    unmount()
    await services.replace(menuEntries, [])
    expect(services.get(commandsFacet)).not.toContainEqual(
      expect.objectContaining({ name: 'Convert to KCL' })
    )
  })
  it('skips the picker for a project STEP file and only reads it after confirmation', async () => {
    const { user, session, rowItem, plan, open, startConversation } =
      await setupStepConversion()
    readFile.mockResolvedValueOnce(new TextEncoder().encode('part data'))
    plan('pro')
    const file = {
      name: 'bracket.stp',
      path: resolve('/projects/Bracket/parts/bracket.stp'),
      isFake: false,
      isFolder: false,
    }
    const context = {
      row: file,
      project: projectPaneData(session.project.peek(), []),
    }
    expect(rowItem?.isVisible?.(context)).toBe(true)
    expect(
      rowItem?.isVisible?.({ ...context, row: { ...file, isFolder: true } })
    ).toBe(false)
    const convertFile = () => rowItem?.onSelect(context)
    convertFile()
    expect(
      await screen.findByRole('dialog', { name: 'Convert to KCL?' })
    ).toHaveTextContent(file.name)
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(readFile).not.toHaveBeenCalled()
    expect(startConversation).not.toHaveBeenCalled()
    convertFile()
    await user.click(await screen.findByRole('button', { name: 'Continue' }))
    expect(open).not.toHaveBeenCalled()
    expect(readFile).toHaveBeenCalledExactlyOnceWith(file.path)
    expect(startConversation).toHaveBeenCalledOnce()
    const attachment = startConversation.mock.calls[0][0]?.attachments[0]
    expect(attachment?.name).toBe(file.name)
    expect(await attachment?.text()).toBe('part data')
  })
  it('stops File > Convert to KCL before the picker in a read-only project', async () => {
    const { convert, open, startConversation } =
      await setupStepConversion(false)
    const error = vi.spyOn(toast, 'error').mockReturnValue('error')
    await convert()
    expect(error).toHaveBeenCalledWith(expect.stringContaining('editable copy'))
    expect(open).not.toHaveBeenCalled()
    expect(startConversation).not.toHaveBeenCalled()
  })
  it('only reads and sends the selected STEP after confirming File > Convert to KCL', async () => {
    const { user, convert, open, readStep, startConversation } =
      await setupStepConversion()

    await convert()
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('plate.stp')
    expect(dialog).toHaveTextContent('Zookeeper reasoning time')
    await convert()
    expect(open).toHaveBeenCalledOnce()
    const checkbox = { name: "Don't show this message again" }
    await user.click(within(dialog).getByRole('checkbox', checkbox))
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(readStep).not.toHaveBeenCalled()
    expect(startConversation).not.toHaveBeenCalled()

    await convert()
    const retry = await screen.findByRole('dialog')
    expect(within(retry).getByRole('checkbox', checkbox)).not.toBeChecked()
    await user.click(within(retry).getByRole('button', { name: 'Continue' }))
    expect(readStep).toHaveBeenCalledExactlyOnceWith('/parts/plate.stp')
    expect(startConversation).toHaveBeenCalledOnce()
    const prompt = startConversation.mock.calls[0][0]
    expect(prompt?.attachments).toHaveLength(1)
    expect(prompt?.attachments[0].name).toBe('plate.stp')
    expect(await prompt?.attachments[0].text()).toBe('STEP data')

    await convert()
    const stale = await screen.findByRole('dialog')
    openProject('Other')
    await user.click(within(stale).getByRole('button', { name: 'Continue' }))
    expect(readStep).toHaveBeenCalledOnce()
    expect(startConversation).toHaveBeenCalledOnce()
  })
  it('drops a confirmed conversion when its provider is removed', async () => {
    const { user, convert, readStep, startConversation } =
      await setupStepConversion()
    await convert()
    const confirm = await screen.findByRole('button', { name: 'Continue' })
    await services.replace(menuEntries, [])
    await user.click(confirm)
    expect(readStep).not.toHaveBeenCalled()
    expect(startConversation).not.toHaveBeenCalled()
  })
  it('dismisses File > Convert to KCL without saving consent or sending across accounts', async () => {
    const { user, convert, readStep, startConversation } =
      await setupStepConversion()
    await convert('team')
    await user.click(await screen.findByRole('checkbox'))
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await convert('enterprise')
    expect(await screen.findByRole('checkbox')).not.toBeChecked()
    signedIn.value = false
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    expect(readStep).not.toHaveBeenCalled()
    expect(startConversation).not.toHaveBeenCalled()
  })
  it('remembers confirmation for File > Convert to KCL but still checks the plan before opening the picker', async () => {
    const { user, convert, open, openExternal, readStep, startConversation } =
      await setupStepConversion()
    await convert('pro')
    await user.click(await screen.findByRole('checkbox'))
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    expect(startConversation).toHaveBeenCalledOnce()

    await convert('pro')
    await waitFor(() => expect(startConversation).toHaveBeenCalledTimes(2))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await convert('free')
    const upgrade = await screen.findByRole('dialog', {
      name: 'Upgrade to convert STEP files to KCL',
    })
    expect(upgrade).toHaveTextContent('Zookeeper can turn STEP files')
    expect(within(upgrade).queryByRole('checkbox')).not.toBeInTheDocument()
    await user.click(within(upgrade).getByRole('button', { name: 'Cancel' }))
    expect(openExternal).not.toHaveBeenCalled()
    await convert('free')
    await user.click(await screen.findByText('View plans'))
    expect(openExternal).toHaveBeenCalledExactlyOnceWith(
      withSiteBaseURL('/zoo-pricing')
    )
    expect(open).toHaveBeenCalledTimes(2)
    expect(readStep).toHaveBeenCalledTimes(2)
    expect(startConversation).toHaveBeenCalledTimes(2)
  })
  it('stops File > Convert to KCL without an upgrade prompt if the plan is unknown', async () => {
    const { convert, open, startConversation } = await setupStepConversion()
    const error = vi.spyOn(toast, 'error').mockReturnValue('error')
    await convert('unknown')
    await waitFor(() =>
      expect(error).toHaveBeenCalledWith(
        expect.stringContaining('Could not verify your plan'),
        expect.anything()
      )
    )
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(open).not.toHaveBeenCalled()
    expect(startConversation).not.toHaveBeenCalled()
  })
  it('opens Project Files on repeated native menu requests and ignores a replaced opening', async () => {
    const user = userEvent.setup()
    const listeners = new Set<
      (data: { menuLabel: 'View.Panes.Project files' }) => void
    >()
    const openFiles = () =>
      act(async () => {
        for (const listener of listeners)
          listener({ menuLabel: 'View.Panes.Project files' })
      })
    vi.stubGlobal('electron', {
      os: { isMac: true },
      menuOn: (
        listener: (data: { menuLabel: 'View.Panes.Project files' }) => void
      ) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    } satisfies Pick<NonNullable<Window['electron']>, 'menuOn'> & {
      os: { isMac: boolean }
    })
    try {
      const session = openProject('Bracket')
      render(
        <TestNavigation>
          <ProjectShell inputs={inputs()} session={session} />
        </TestNavigation>
      )
      const files = () =>
        screen.queryByRole('region', { name: 'Project Files' })
      const collapse = async () =>
        user.click(
          await screen.findByRole('button', { name: 'Collapse Project Files' })
        )
      await collapse()
      expect(files()).toBeNull()
      await openFiles()
      expect(files()).toBeVisible()
      await openFiles()
      expect(files()).toBeVisible()
      await collapse()
      expect(files()).toBeNull()
      act(() => {
        openProject('Other')
      })
      await openFiles()
      expect(files()).toBeNull()
    } finally {
      localStorage.removeItem('zds.workspace.project')
      vi.unstubAllGlobals()
    }
  })
  it('marks the project view ready after the native editor menu installs', async () => {
    const original = window.electron
    const menu = Promise.withResolvers<undefined>()
    const createEditorPageMenu = vi.fn(() => menu.promise)
    window.electron = {
      os: {
        isMac: true,
      },
      createEditorPageMenu,
      menuOn: () => () => {},
    } as unknown as Window['electron']
    try {
      render(
        <TestNavigation>
          <ProjectShell inputs={inputs()} session={openProject('Bracket')} />
        </TestNavigation>
      )
      const marker = await screen.findByTestId('native-file-menu')
      expect(createEditorPageMenu).toHaveBeenCalledOnce()
      expect(marker).toHaveAttribute('data-native-file-menu', 'false')

      await act(async () => menu.resolve(undefined))
      expect(marker).toHaveAttribute('data-native-file-menu', 'true')
    } finally {
      window.electron = original
    }
  })
  it('routes Code undo through the project while direct undo stays local', async () => {
    services
      .required(projectSessionService)
      .openProject(createSession('Bracket').project.value)
    const editors = services.required(editorsService)
    const first = requireSuccess(
      editors.openEditor('/projects/Bracket/first.kcl', 'a')
    )
    const second = requireSuccess(
      editors.openEditor('/projects/Bracket/second.kcl', 'b')
    )
    const code = codeSurface(editors, first)
    render(<CodeMirrorView view={code} active />)
    act(() => {
      first.dispatch({ changes: { from: 1, insert: '1' } })
      second.dispatch({ changes: { from: 1, insert: '2' } })
    })
    await act(async () => {
      fireEvent(
        code.contentDOM,
        new InputEvent('beforeinput', {
          inputType: 'historyUndo',
          bubbles: true,
          cancelable: true,
        })
      )
    })
    expect(first.contents.peek()).toBe('a1')
    expect(second.contents.peek()).toBe('b')
    await act(async () => {
      fireEvent.keyDown(code.contentDOM, {
        key: 'z',
        metaKey: true,
        shiftKey: true,
      })
    })
    expect(second.contents.peek()).toBe('b2')
    act(() => {
      first.undo()
    })
    expect(first.contents.peek()).toBe('a')
    expect(second.contents.peek()).toBe('b2')
  })

  it('undoes and redoes changes across open documents from the project header', async () => {
    const session = services
      .required(projectSessionService)
      .openProject(createSession('Bracket').project.value)
    const editors = services.required(editorsService)
    const first = requireSuccess(
      editors.openEditor('/projects/Bracket/first.kcl', 'one')
    )
    const second = requireSuccess(
      editors.openEditor('/projects/Bracket/second.kcl', 'two')
    )
    render(
      <TestNavigation>
        <ProjectShell inputs={inputs()} session={session} />
      </TestNavigation>
    )
    expect(
      within(screen.getByTestId('app-header-end')).queryByTestId(
        'app-header-undo-redo'
      )
    ).toBeNull()
    const end = within(screen.getByRole('region', { name: 'Workspace status' }))
    const controls = within(await end.findByTestId('app-header-undo-redo'))
    expect(
      within(screen.getByTestId('app-header')).queryByRole('button', {
        name: 'Reload',
      })
    ).toBeNull()
    const undo = controls.getByRole('button', { name: 'Undo' })
    const redo = controls.getByRole('button', { name: 'Redo' })
    expect(undo).toBeDisabled()
    act(() => {
      first.dispatch({ changes: { from: 0, to: 3, insert: 'first' } })
      second.dispatch({ changes: { from: 0, to: 3, insert: 'second' } })
    })
    await act(async () => fireEvent.click(undo))
    expect(first.contents.peek()).toBe('first')
    expect(second.contents.peek()).toBe('two')
    await act(async () => fireEvent.click(undo))
    expect(first.contents.peek()).toBe('one')
    await act(async () => fireEvent.click(redo))
    expect(first.contents.peek()).toBe('first')
    expect(second.contents.peek()).toBe('two')
  })

  const starterKcl = '@settings(kclVersion = 3.0)\n'

  it.each([
    ['files', 'Project Files'],
    ['editors.code', 'Text Editor'],
  ])('reveals %s once when navigating to the workspace', async (id, label) => {
    const path = '/projects/Bracket/notes.txt'
    const session = openProject('Bracket', [
      { name: 'notes.txt', path, children: null },
    ])
    const editors = services.required(editorsService)
    const editor = requireSuccess(editors.openEditor(path, 'draft'))
    const group = requireSuccess(
      editors.createAreaGroup(editor, 'editors.code')
    )
    editors.revealArea(group.id)
    await renderFilesPane(
      session,
      undefined,
      '/local/%2Fprojects%2FBracket?file=notes.txt&workspace=code'
    )
    const tabs = services.required(workspaceTabsService)
    const collapse = () =>
      screen.findByRole('button', { name: 'Collapse ' + label })
    fireEvent.click(await collapse())
    const current = tabs.selection.peek()
    if (!current) throw new Error('Expected a selected tab')
    await act(async () => {
      await current.select(current.workspace.id, id)
    })
    const region = await screen.findByRole('region', { name: label })
    await vi.waitFor(() =>
      expect(region.contains(document.activeElement)).toBe(true)
    )
    fireEvent.click(await collapse())
    const router = services.required(routerService)
    await act(async () => {
      await router.navigate(-1)
    })
    await act(async () => {
      await router.navigate(1)
    })
    expect(
      await screen.findByRole('button', { name: 'Expand ' + label })
    ).toBeVisible()
  })

  it.each(['click', 'dblClick'] as const)(
    'keeps the active PNG in Image without opening Text Editor on %s',
    async (action) => {
      await services.replace(menuEntries, [imageExtension])
      const path = '/projects/Bracket/part.png'
      const session = openProject('Bracket', [
        { name: 'part.png', path, children: null },
      ])
      const editors = services.required(editorsService)
      const editor = requireSuccess(
        editors.openEditor(path, {
          bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
        })
      )
      requireSuccess(editors.createAreaGroup(editor))
      await renderFilesPane(
        session,
        undefined,
        '/local/%2Fprojects%2FBracket?file=part.png'
      )
      const user = userEvent.setup()
      const image = await screen.findByRole('region', { name: 'Image' })
      await user[action](
        await screen.findByRole('treeitem', { name: 'part.png' })
      )
      expect(image).toBeVisible()
      expect(screen.queryByRole('region', { name: 'Text Editor' })).toBeNull()
    }
  )

  it('keeps the file switcher in sync with visible entries and the active editor', async () => {
    const entry = (name: string) => ({
      name,
      path: '/projects/Bracket/' + name,
      children: null,
    })
    const session = openProject(
      'Bracket',
      ['notes.txt', 'other.txt', 'project.toml', '.hidden'].map(entry)
    )
    const editors = services.required(editorsService)
    const original = requireSuccess(
      editors.openEditor(entry('notes.txt').path, 'draft')
    )
    requireSuccess(editors.createAreaGroup(original))
    await renderFilesPane(
      session,
      undefined,
      '/local/%2Fprojects%2FBracket?file=notes.txt'
    )
    const user = userEvent.setup()
    const trigger = screen.getByRole('button', {
      name: 'Switch file, notes.txt',
    })
    await user.click(trigger)
    expect(
      await screen.findByRole('option', { name: 'notes.txt', selected: true })
    ).toBeVisible()
    expect(screen.getAllByRole('option')).toHaveLength(2)
    act(() => {
      services.required(settingsService).current.value.app.showAllFiles.user =
        true
    })
    for (const name of ['project.toml', '.hidden']) {
      expect(screen.getByRole('option', { name })).toBeVisible()
      expect(screen.getByRole('treeitem', { name })).toBeVisible()
    }
    const project = session.project.peek()
    act(() => {
      services.required(projectSessionService).updateProject(session, {
        ...project,
        contents: {
          ...project.contents,
          children: ['notes.txt', 'renamed.txt'].map(entry),
        },
      })
    })
    expect(screen.queryByRole('option', { name: 'other.txt' })).toBeNull()
    await user.click(screen.getByRole('option', { name: 'renamed.txt' }))
    expect(
      await screen.findByRole('treeitem', {
        name: 'renamed.txt',
        selected: true,
      })
    ).toBeVisible()
    expect(
      screen.getByRole('button', { name: 'Switch file, renamed.txt' })
    ).toBeVisible()
    await user.click(screen.getByRole('treeitem', { name: 'notes.txt' }))
    await user.click(
      await screen.findByRole('button', { name: 'Switch file, notes.txt' })
    )
    expect(
      await screen.findByRole('option', { name: 'notes.txt', selected: true })
    ).toBeVisible()
    expect(original.contents.peek()).toBe('draft')
  })

  it('reveals the selected hidden file without changing Show All Files', async () => {
    const session = openProject(
      'Bracket',
      ['.hidden.txt', '.another.txt', 'notes.txt'].map((name) => ({
        name,
        path: '/projects/Bracket/' + name,
        children: null,
      }))
    )
    const editors = services.required(editorsService)
    const editor = requireSuccess(
      editors.openEditor('/projects/Bracket/.hidden.txt', 'draft')
    )
    requireSuccess(editors.createAreaGroup(editor))
    await renderFilesPane(
      session,
      undefined,
      '/local/%2Fprojects%2FBracket?file=.hidden.txt'
    )
    const user = userEvent.setup()
    expect(screen.queryByRole('treeitem', { name: '.hidden.txt' })).toBeNull()
    await user.click(
      await screen.findByRole('button', { name: 'Switch file, .hidden.txt' })
    )
    await user.click(
      await screen.findByRole('button', { name: 'Reveal in Project Files' })
    )
    expect(
      await screen.findByRole('treeitem', {
        name: '.hidden.txt',
        selected: true,
      })
    ).toBeVisible()
    expect(screen.queryByRole('treeitem', { name: '.another.txt' })).toBeNull()
    expect(
      services.required(settingsService).current.value.app.showAllFiles
        .currentSignal.value
    ).toBeFalsy()
  })

  it('follows a rename while locked and offers unlock when the file disappears', async () => {
    const root = '/projects/Bracket'
    const entry = (name: string) => ({
      name,
      path: root + '/' + name,
      children: null,
    })
    const session = openProject('Bracket', [
      entry('notes.txt'),
      entry('other.txt'),
    ])
    const editors = services.required(editorsService)
    const original = requireSuccess(
      editors.openEditor(entry('notes.txt').path, 'original')
    )
    const other = requireSuccess(
      editors.openEditor(entry('other.txt').path, 'other')
    )
    requireSuccess(editors.createAreaGroup(original))
    requireSuccess(editors.createAreaGroup(other))
    await renderFilesPane(
      session,
      undefined,
      '/local/%2Fprojects%2FBracket?file=notes.txt'
    )
    const code = () =>
      within(screen.getByRole('region', { name: 'Text Editor' }))
    await userEvent.click(
      code().getByRole('button', { name: 'Lock to this file' })
    )
    const router = services.required(routerService)
    await act(async () =>
      router.navigate('/local/%2Fprojects%2FBracket?file=other.txt')
    )
    expect(code().getByText('notes.txt')).toBeVisible()
    const switcher = screen.getByRole('button', {
      name: 'Switch file, other.txt',
    })
    expect(switcher).toHaveAttribute('title', 'other.txt')
    const bar = screen.getByRole('region', { name: 'Workspace status' })
    expect(within(bar).getByText('Bracket')).toBeVisible()
    expect(switcher).not.toHaveTextContent('Bracket')
    expect(screen.getByTestId('app-header').nextElementSibling).toBe(bar)
    expect(bar.nextElementSibling).toContainElement(
      screen.getByRole('main', { name: 'Editor views' })
    )
    expect(within(bar).getAllByRole('button')[0]).toBe(switcher)
    expect(screen.queryByRole('contentinfo')).toBeNull()
    await userEvent.click(
      screen.getByRole('button', { name: 'Collapse Project Files' })
    )
    await userEvent.click(switcher)
    await userEvent.click(
      await screen.findByRole('button', { name: 'Reveal in Project Files' })
    )
    expect(
      await screen.findByRole('button', { name: 'Collapse Project Files' })
    ).toBeVisible()
    expect(
      await screen.findByRole('treeitem', { name: /other.txt/, selected: true })
    ).toBeVisible()
    expect(code().getByText('notes.txt')).toBeVisible()
    const tabs = services.required(workspaceTabsService)
    const arrangement = tabs.selection.peek()!.arrangement
    act(() => arrangement.begin())
    await userEvent.click(
      code().getByRole('button', { name: 'Unlock and follow selected file' })
    )
    expect(code().getByText('other.txt')).toBeVisible()
    act(() => arrangement.cancel())
    expect(code().getByText('notes.txt')).toBeVisible()
    const originalTab = tabs.activeId.peek()!
    const destination = '/local/%2Fprojects%2FBracket?file=other.txt'
    await act(async () =>
      router.navigate(destination, {
        state: workspaceTabHistory('independent-tab:explicit'),
      })
    )
    expect(code().getByText('other.txt')).toBeVisible()
    expect(
      code().getByRole('button', { name: 'Lock to this file' })
    ).toBeVisible()
    await act(async () =>
      router.navigate(destination, {
        state: workspaceTabHistory(originalTab),
      })
    )
    expect(code().getByText('notes.txt')).toBeVisible()
    act(() => {
      original.dispatch({ changes: { from: 0, insert: 'a' } })
      other.dispatch({ changes: { from: 0, insert: 'b' } })
    })
    const content = code().getByRole('textbox')
    await act(async () => {
      fireEvent.keyDown(content, { key: 'z', metaKey: true })
    })
    expect(original.contents.peek()).toBe('original')
    expect(other.contents.peek()).toBe('bother')
    const refresh = (names: string[]) => {
      const project = session.project.peek()
      services.required(projectSessionService).updateProject(session, {
        ...project,
        contents: { ...project.contents, children: names.map(entry) },
      })
    }
    act(() => {
      editors.setSource(original.id, entry('renamed.txt').path)
      refresh(['renamed.txt', 'other.txt'])
    })
    expect(code().getByText('renamed.txt')).toBeVisible()
    act(() => refresh(['other.txt']))
    expect(code().getByText(/Locked file unavailable/)).toBeVisible()
    await userEvent.click(
      code().getByRole('button', { name: 'Unlock and follow selected file' })
    )
    expect(code().getByText('other.txt')).toBeVisible()
  })

  it('selects the broken SVG tag in Text Editor and offers Zookeeper the same source issue', async () => {
    const ask = vi.fn()
    await services.replace(menuEntries, [
      editorProblems,
      imageExtension,
      contribute(workspaceAreasFacet, () => ({
        id: 'ttc',
        scope: 'project' as const,
        label: 'Zookeeper',
        icon: 'sparkles' as const,
        Component: () => null,
        fixer: {
          priority: -1000,
          actionLabel: 'Ask Zookeeper',
          text: { fix: ask },
        },
      })),
    ])
    const path = '/projects/Bracket/part.svg'
    const session = openProject('Bracket', [
      { name: 'part.svg', path, children: null },
    ])
    const editors = services.required(editorsService)
    const text = '<svg xmlns="http://www.w3.org/2000/svg">\n<g></svg>'
    const editor = requireSuccess(editors.openEditor(path, text))
    requireSuccess(editors.createAreaGroup(editor))
    await renderFilesPane(
      session,
      undefined,
      '/local/%2Fprojects%2FBracket?file=part.svg'
    )
    const user = userEvent.setup()
    const chip = await screen.findByRole('button', {
      name: /^1 error, 0 warnings.*Fix in Text Editor/,
    })
    fireEvent.contextMenu(chip)
    await user.click(screen.getByRole('option', { name: /Ask Zookeeper/ }))
    expect(ask).toHaveBeenCalledWith(
      expect.objectContaining({
        problems: [
          expect.objectContaining({
            from: text.indexOf('</svg>'),
            to: text.length,
          }),
        ],
      })
    )
    await user.click(screen.getByRole('button', { name: /^Image.*1 error/ }))
    await screen.findByRole('region', { name: 'Text Editor' })
    const view = editors.areaGroups
      .peek()
      .find(
        (group) =>
          group.editor === editor && group.codeView.peek()?.dom.isConnected
      )
      ?.codeView.peek()
    if (!view) throw new Error('Expected an attached SVG text editor')
    await waitFor(() => {
      const { from, to } = view.state.selection.main
      expect(view.state.sliceDoc(from, to)).toBe('</svg>')
      expect(diagnosticCount(view.state)).toBe(1)
    })
    // Happy DOM fires selectionchange synchronously during CodeMirror updates.
    view.contentDOM.blur()
    act(() =>
      view.dispatch({
        changes: { from: text.indexOf('</svg>'), insert: '</g>' },
      })
    )
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /1 error/ })).toBeNull()
    )
    expect(diagnosticCount(view.state)).toBe(0)
  })

  it('reports an unreadable PNG without opening a text buffer or offering a text fix', async () => {
    const connected = signal(false)
    const ask = vi.fn()
    await services.replace(menuEntries, [
      editorProblems,
      imageExtension,
      contribute(workspaceAreasFacet, () => ({
        id: 'ttc',
        scope: 'project' as const,
        label: 'Zookeeper',
        icon: 'sparkles' as const,
        Component: () => null,
        fixer: {
          priority: -1000,
          actionLabel: 'Ask Zookeeper',
          binary: { available: () => connected.value, fix: ask },
        },
      })),
    ])
    const root = '/projects/Bracket/'
    const session = openProject(
      'Bracket',
      ['notes.txt', 'broken.PNG'].map((name) => ({
        name,
        path: root + name,
        children: null,
      }))
    )
    const editors = services.required(editorsService)
    const editor = requireSuccess(
      editors.openEditor(root + 'notes.txt', 'unsaved draft')
    )
    const group = requireSuccess(
      editors.createAreaGroup(editor, 'editors.code')
    )
    editors.revealArea(group.id, 'editors.code')
    await renderFilesPane(
      session,
      undefined,
      '/local/%2Fprojects%2FBracket?file=notes.txt'
    )
    const user = userEvent.setup()
    await user.click(
      await screen.findByRole('treeitem', { name: 'broken.PNG' })
    )
    expect(await screen.findByRole('region', { name: 'Image' })).toBeVisible()
    const chip = await screen.findByRole('button', {
      name: /^1 error, 0 warnings/,
    })
    expect(chip).toHaveAttribute('aria-disabled', 'true')
    expect(
      screen.getByRole('button', { name: /^Image.*1 error/ })
    ).toBeVisible()
    await user.hover(chip)
    const panel = await screen.findByRole('tooltip', {
      name: /missing the PNG signature/,
    })
    expect(panel).toHaveTextContent('broken.PNG')
    expect(panel).toHaveTextContent('missing the PNG signature')
    expect(panel).not.toHaveTextContent('Line 1')
    fireEvent.contextMenu(chip)
    expect(screen.queryByRole('combobox', { name: 'Fix in' })).toBeNull()
    await act(async () => {
      connected.value = true
    })
    expect(chip).toHaveAccessibleName(/Ask Zookeeper/)
    fireEvent.contextMenu(chip)
    const fallback = await screen.findByRole('option', {
      name: /Ask Zookeeper/,
    })
    expect(screen.queryByRole('option', { name: /Text Editor/ })).toBeNull()
    await user.click(fallback)
    expect(ask).toHaveBeenCalledWith(
      session,
      expect.objectContaining({ path: root + 'broken.PNG', severity: 'error' })
    )
    await user.click(await screen.findByRole('treeitem', { name: 'notes.txt' }))
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /1 error/ })).toBeNull()
    )
    expect(editor.contents.peek()).toBe('unsaved draft')
  })

  it('reveals collapsed Code when the selected text file is activated again', async () => {
    const path = '/projects/Bracket/notes.txt'
    const session = openProject('Bracket', [
      { name: 'notes.txt', path, children: null },
    ])
    const editors = services.required(editorsService)
    const editor = requireSuccess(editors.openEditor(path, 'draft'))
    const group = requireSuccess(
      editors.createAreaGroup(editor, 'editors.code')
    )
    editors.revealArea(group.id, 'editors.code')
    await renderFilesPane(
      session,
      undefined,
      '/local/%2Fprojects%2FBracket?file=notes.txt'
    )
    const user = userEvent.setup()
    await user.click(
      await screen.findByRole('button', { name: 'Collapse Text Editor' })
    )
    expect(screen.queryByRole('region', { name: 'Text Editor' })).toBeNull()
    await user.click(await screen.findByRole('treeitem', { name: 'notes.txt' }))
    expect(
      await screen.findByRole('region', { name: 'Text Editor' })
    ).toBeVisible()
    expect(editor.contents.peek()).toBe('draft')
  })

  it.each(['working copy', 'saved revision'])(
    'preserves layout undo through a Markdown link and Back in a cloud %s',
    async (kind) => {
      await services.replace(menuEntries, [executorsExtension])
      const root = '/projects/Bracket'
      const { contents, metadata } = createSession(
        'Bracket',
        ['guide.md', 'part one.kcl'].map((name) => ({
          name,
          path: root + '/' + name,
          children: null,
        }))
      ).project.peek()
      const origin = { type: 'cloud', projectId: 'bracket' } as const
      const revision = kind === 'saved revision'
      const session = services.required(projectSessionService).openProject(
        revision
          ? {
              contents,
              metadata,
              version: {
                origin,
                versionId: 'v1',
                label: 'One',
                caseSensitive: true,
                signal: new AbortController().signal,
              },
            }
          : { contents, metadata, storage: origin }
      )
      const prefix = revision ? '?version=v1&' : '?'
      const editors = services.required(editorsService)
      // This fixture bypasses the project loader that prepares the target editor.
      const part = requireSuccess(
        editors.openEditor(root + '/part one.kcl', '')
      )
      requireSuccess(editors.createAreaGroup(part))
      const editor = requireSuccess(
        editors.openEditor(
          root + '/guide.md',
          revision ? '[Part](part%20one.kcl)' : '[Part](part%20one.kcl#body)'
        )
      )
      requireSuccess(editors.createAreaGroup(editor))
      await renderFilesPane(
        session,
        undefined,
        '/project/bracket' + prefix + 'file=guide.md&workspace=code'
      )
      const tabs = services.required(workspaceTabsService)
      const selection = tabs.selection.peek()
      if (!selection) throw new Error('Missing workspace selection')
      act(() =>
        selection.arrangement.set(area('preview', 'file', 'markdown.preview'))
      )
      expect(selection.arrangement.canUndo()).toBe(true)
      fireEvent.click(await screen.findByRole('link', { name: 'Part' }))
      const router = services.required(routerService)
      await waitFor(() =>
        expect(selectionEntry(router.selection.peek()).search).toBe(
          prefix + 'file=part+one.kcl&workspace=code'
        )
      )
      expect(selectionEntry(router.selection.peek()).pathname).toBe(
        '/project/bracket'
      )
      expect(tabs.activeId.peek()).toBe(selection.tabId)
      await act(() => router.navigate(-1))
      await screen.findByRole('link', { name: 'Part' })
      expect(tabs.activeId.peek()).toBe(selection.tabId)
      expect(tabs.selection.peek()?.arrangement.canUndo()).toBe(true)
      await act(async () => selection.arrangement.undo())
      expect(screen.queryByRole('link', { name: 'Part' })).toBeNull()
    }
  )

  it.each(['local', 'cloud'])(
    'opens a nested %s file in a new window without navigating the current tab',
    async (kind) => {
      const openInNewWindow = vi.fn().mockResolvedValue(undefined)
      vi.stubGlobal('electron', {
        openInNewWindow,
        os: { isMac: true },
        menuOn: () => () => {},
      })
      const { contents, metadata } = createSession('Bracket', [
        {
          name: 'parts',
          path: '/projects/Bracket/parts',
          children: [
            {
              name: 'base #1.kcl',
              path: '/projects/Bracket/parts/base #1.kcl',
              children: null,
            },
          ],
        },
      ]).project.value
      const session = services.required(projectSessionService).openProject({
        contents,
        metadata,
        ...(kind === 'cloud'
          ? {
              version: {
                origin: { type: 'cloud' as const, projectId: 'bracket' },
                versionId: 'v1',
                label: 'One',
                caseSensitive: true,
                signal: new AbortController().signal,
              },
            }
          : {}),
      })
      const route =
        kind === 'cloud'
          ? '/project/bracket?version=v1'
          : '/local/%2Fprojects%2FBracket'
      await renderFilesPane(session, undefined, route)
      const tabs = services.required(workspaceTabsService)
      const original = tabs.activeId.peek()
      fireEvent.click(await screen.findByRole('treeitem', { name: 'parts' }))
      fireEvent.contextMenu(
        await screen.findByRole('treeitem', { name: 'base #1.kcl' })
      )
      fireEvent.click(await screen.findByText('Open in new window'))
      const expected = new URL(route, 'https://app.zoo.dev')
      expected.searchParams.set('file', 'parts/base #1.kcl')
      expect(openInNewWindow).toHaveBeenCalledExactlyOnceWith(
        expected.pathname + expected.search
      )
      expect(tabs.activeId.peek()).toBe(original)
      expect(readFile).not.toHaveBeenCalled()
    }
  )

  it.each(['current', 'new', 'switcher', 'cancel'])(
    'reveals source and waits for approval before opening a large file (%s)',
    async (destination) => {
      const session = openProject('Bracket', [
        {
          name: 'notes.txt',
          path: '/projects/Bracket/notes.txt',
          children: null,
        },
        {
          name: 'large.txt',
          path: '/projects/Bracket/large.txt',
          children: null,
        },
      ])
      const editors = services.required(editorsService)
      const editor = requireSuccess(
        editors.openEditor('/projects/Bracket/notes.txt', 'draft')
      )
      const group = requireSuccess(
        editors.createAreaGroup(editor, 'editors.code')
      )
      editors.revealArea(group.id, 'editors.code')
      await renderFilesPane(
        session,
        undefined,
        '/local/%2Fprojects%2FBracket?file=notes.txt'
      )
      const codeMenu = { name: 'Code Editor menu' }
      expect(await screen.findByRole('button', codeMenu)).toBeVisible()
      const user = userEvent.setup()
      const original = screen.getByRole('region', { name: 'Text Editor' })
      const files = screen.getByRole('region', { name: 'Project Files' })
      await user.click(
        within(files).getByRole('button', { name: 'Show area types' })
      )
      await user.click(screen.getByRole('option', { name: 'Text Editor' }))
      expect(
        screen.getAllByRole('region', { name: 'Text Editor' })
      ).toHaveLength(2)
      await user.click(
        within(original).getByRole('button', { name: 'Show area types' })
      )
      await user.click(screen.getByRole('option', { name: 'Project Files' }))
      expect(
        screen.getAllByRole('region', { name: 'Text Editor' })
      ).toHaveLength(1)
      const visible = editors.areaGroups
        .peek()
        .find((other) => other !== group && other.editor === editor)
      const code = visible?.codeView.peek()
      expect(code).toBeDefined()
      if (!code) throw new Error('Expected a second Code presentation')
      expect(
        screen.getByRole('region', { name: 'Text Editor' })
      ).toContainElement(code.dom)
      const navigate = createModelingSourceNavigation({
        editor,
        editors,
        projects: services.required(projectSessionService),
        files: services.required(fileOperationsService),
        onDispose: () => {},
      })
      await act(async () =>
        navigate({ source: 'draft', range: [1, 4, 0], isCurrent: () => true })
      )
      expect(
        code.state.sliceDoc(
          code.state.selection.main.from,
          code.state.selection.main.to
        )
      ).toBe('raf')
      await user.click(
        within(screen.getByRole('region', { name: 'Text Editor' })).getByRole(
          'button',
          {
            name: 'Collapse Text Editor',
          }
        )
      )
      expect(screen.queryByRole('region', { name: 'Text Editor' })).toBeNull()
      const detached = group.codeView.peek()
      expect(detached?.dom.isConnected).toBe(false)

      let navigation: Promise<void> | undefined
      act(() => {
        navigation = navigate({
          source: 'draft',
          range: [1, 4, 0],
          isCurrent: () => true,
        })
      })
      await act(async () => navigation)
      const reopened = screen.getByRole('region', { name: 'Text Editor' })
      const reopenedCode = editors.areaGroups
        .peek()
        .map((candidate) => candidate.codeView.peek())
        .find((view) => view && reopened.contains(view.dom))
      expect(reopenedCode?.state.selection.main).toMatchObject({
        from: 1,
        to: 4,
      })
      expect(detached?.state.selection.main).toMatchObject({ from: 0, to: 0 })
      readFile.mockResolvedValueOnce(
        new Uint8Array(MAX_EDITOR_TEXT_FILE_BYTES + 1)
      )
      const tabs = services.required(workspaceTabsService)
      const originalTab = tabs.activeId.peek()
      const row = await screen.findByRole('treeitem', { name: 'large.txt' })
      if (destination === 'new') {
        fireEvent.contextMenu(row)
        fireEvent.click(await screen.findByText('Open in new Tab'))
      } else if (destination === 'switcher' || destination === 'cancel') {
        await user.click(
          screen.getByRole('button', { name: 'Switch file, notes.txt' })
        )
        await user.click(
          await screen.findByRole('option', { name: 'large.txt' })
        )
      } else fireEvent.click(row)
      const approve = await screen.findByRole('button', { name: 'Open anyway' })
      expect(
        screen.getByText('This file is too large to open automatically.')
      ).toBeVisible()
      expect(screen.queryByRole('button', codeMenu)).toBeNull()
      expect(editor.contents.peek()).toBe('draft')
      const currentFile = () =>
        new URLSearchParams(
          selectionEntry(services.required(routerService).selection.peek())
            .search
        ).get('file')
      expect(currentFile()).toBe('notes.txt')
      expect(tabs.activeId.peek()).toBe(originalTab)
      if (destination === 'cancel') {
        await user.click(
          screen.getByRole('button', { name: 'Switch file, notes.txt' })
        )
        await user.click(
          await screen.findByRole('option', { name: 'notes.txt' })
        )
        expect(approve.isConnected).toBe(false)
        expect(currentFile()).toBe('notes.txt')
        expect(editor.contents.peek()).toBe('draft')
        return
      }
      fireEvent.click(approve)
      await vi.waitFor(() => expect(currentFile()).toBe('large.txt'))
      if (destination === 'new') {
        expect(tabs.activeId.peek()).not.toBe(originalTab)
        const strip = within(
          await screen.findByRole('navigation', { name: 'Workspace tabs' })
        )
        const title = session.project.peek().metadata.title
        expect(strip.getByTitle(title)).toBeVisible()
        expect(strip.getByTitle(title + ' / large.txt')).toBeVisible()
        expect(tabs.items.peek()).toContainEqual(
          expect.objectContaining({ id: originalTab, file: 'notes.txt' })
        )
      } else expect(tabs.activeId.peek()).toBe(originalTab)
      await vi.waitFor(() =>
        expect(
          editors.editors
            .peek()
            .some((e) => e.src.peek() === '/projects/Bracket/large.txt')
        ).toBe(true)
      )
      expect(screen.queryByRole('button', { name: 'Open anyway' })).toBeNull()
      expect(await screen.findByRole('button', codeMenu)).toBeVisible()
    }
  )

  async function renderFilesPane(
    session: OpenProjectSession,
    storage?: ProjectStorage,
    route = '/'
  ) {
    await services.replace(fileInputs, [
      provideWasmPromise(() =>
        Promise.resolve({
          change_kcl_version: () => starterKcl,
          import_file_extensions: () => [],
        } as unknown as ModuleType)
      ),
      ...(storage
        ? [contribute(projectStorageProvidersFacet, () => () => storage)]
        : []),
    ])
    const shell = inputs()
    await act(async () => {
      render(
        <TestNavigation
          initialEntries={[route]}
          service={services.required(routerService)}
        >
          <ProjectShell inputs={shell} session={session} />
        </TestNavigation>
      )
    })
    await screen.findByRole('main', { name: 'Editor views' })
  }

  it('protects only the owning editor while deleting from a retained opening', async () => {
    const root = await mkdtemp(join(tmpdir(), 'retained-removal-'))
    try {
      const path = join(root, 'part.kcl')
      await writeFile(path, 'original')
      const projects = services.required(projectSessionService)
      const editors = services.required(editorsService)
      const data = {
        contents: await getProjectContents(testFileOperations, root),
        metadata: { title: 'Part', readWriteAccess: true },
      }
      const first = projects.openProject(data)
      const release = projects.retain(first)
      if (release instanceof Error) throw release
      const original = requireSuccess(editors.openEditor(path, 'first'))
      const second = projects.openProject(data)
      const other = requireSuccess(editors.openEditor(path, 'second'))
      const history = services.required(projectHistoryService).forSession(first)
      const pane = createProjectPaneFiles(
        first,
        projects,
        editors,
        testFileOperations,
        undefined,
        history
      )
      const removal = pane.remove(path, false, '')
      expect(original.readOnly.peek()).toBe(true)
      expect(other.readOnly.peek()).toBe(false)
      await removal
      expect(original.signal.aborted).toBe(true)
      expect(other.signal.aborted).toBe(false)
      expect(second.project.peek()).toBe(data)
      expect(pane.entries.peek()).toEqual([])
      expect(await history.run('undo')).toBe(true)
      expect(await readDisk(path, 'utf8')).toBe('original')
      expect(projects.currentSession.peek()).toBe(second)
      release()
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it.each(['retained', 'closed'])(
    'targets only the %s opening during a delayed file move',
    async (state) => {
      const projects = services.required(projectSessionService)
      const editors = services.required(editorsService)
      const from = '/projects/Bracket/part.kcl'
      const to = '/projects/Bracket/new.kcl'
      const project = {
        ...createSession('Bracket', [
          { name: 'part.kcl', path: from, children: null },
        ]).project.peek(),
        metadata: { title: 'Bracket', readWriteAccess: true },
      }
      const first = projects.openProject(project)
      const release = projects.retain(first)
      if (release instanceof Error) throw release
      const original = requireSuccess(editors.openEditor(from, 'original'))
      const pending = Promise.withResolvers<undefined>()
      const started = Promise.withResolvers<undefined>()
      const pane = createProjectPaneFiles(first, projects, editors, {
        ...testFileOperations,
        rename: async () => {
          started.resolve(undefined)
          await pending.promise
        },
      })
      const moving = pane.rename(from, to)
      await started.promise
      const second = projects.openProject(project)
      const other = requireSuccess(editors.openEditor(from, 'other'))
      if (state === 'closed') release()
      pending.resolve(undefined)
      await moving
      expect(second.project.peek()).toBe(project)
      expect(other.src.peek()).toBe(from)
      expect(other.signal.aborted).toBe(false)
      if (state === 'retained') {
        expect(original.src.peek()).toBe(to)
        expect(pane.entries.peek().map((file) => file.path)).toEqual([to])
        release()
      } else {
        expect(first.signal.aborted).toBe(true)
        expect(first.project.peek()).toBe(project)
      }
    }
  )

  it.each([
    ['New file', 'notes.txt'],
    ['New folder', 'parts'],
  ])('%s creates the named entry in the open project', async (button, name) => {
    const root = await mkdtemp(join(tmpdir(), 'project-sidebar-'))
    try {
      const session = services.required(projectSessionService).openProject({
        contents: { name: basename(root), path: root, children: [] },
        metadata: { title: 'Bracket', readWriteAccess: true },
      })
      const user = userEvent.setup()
      await renderFilesPane(session)
      const pane = within(
        await screen.findByRole('region', { name: 'Project Files' })
      )
      await user.click(
        await pane.findByRole('button', { name: 'Project Files menu' })
      )
      await user.click(await screen.findByRole('menuitem', { name: button }))
      const field = await pane.findByRole('textbox')
      expect(field).toHaveFocus()
      expect(session.project.value.contents.children).toEqual([])
      fireEvent.change(field, { target: { value: name } })
      fireEvent.keyUp(field, { key: 'Enter' })
      expect(await pane.findByText(name)).toBeVisible()
      const entry = await stat(join(root, name))
      expect(entry.isDirectory()).toBe(button === 'New folder')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it.each([
    { existingNames: ['main.kcl'], createdName: 'widget.kcl' },
    { existingNames: ['main.kcl', 'widget.kcl'], createdName: 'widget-1.kcl' },
  ])(
    'creates and opens $createdName from the Files sidebar',
    async ({ existingNames, createdName }) => {
      const root = await mkdtemp(join(tmpdir(), 'project-sidebar-'))
      try {
        const children = existingNames.map((name) => ({
          name,
          path: join(root, name),
          children: null,
        }))
        for (const { path } of children) await writeFile(path, starterKcl)
        const projects = services.required(projectSessionService)
        const session = projects.openProject({
          contents: { name: basename(root), path: root, children },
          metadata: { title: 'Bracket', readWriteAccess: true },
        })
        const editors = services.required(editorsService)
        const main = requireSuccess(
          editors.openEditor(join(root, 'main.kcl'), starterKcl)
        )
        editors.revealArea(requireSuccess(editors.createAreaGroup(main)).id)
        await renderFilesPane(session)
        await vi.waitFor(() => {
          expect(screen.getByTestId('app-header-file-name')).toHaveTextContent(
            'main.kcl'
          )
        })

        const pane = within(
          await screen.findByRole('region', { name: 'Project Files' })
        )
        const user = userEvent.setup()
        await user.click(
          await pane.findByRole('button', { name: 'Project Files menu' })
        )
        await user.click(
          await screen.findByRole('menuitem', { name: 'New file' })
        )
        const field = await pane.findByRole('textbox')
        fireEvent.change(field, { target: { value: 'widget' } })
        fireEvent.keyUp(field, { key: 'Enter' })

        const createdPath = join(root, createdName)
        await vi.waitFor(async () => {
          expect(await readDisk(createdPath, 'utf8')).toBe(starterKcl)
        })
        expect(
          await pane.findByRole('treeitem', { name: createdName })
        ).toBeVisible()
        expect(projects.listFiles()).toContainEqual(
          expect.objectContaining({ path: createdPath })
        )
        await vi.waitFor(() => {
          expect(screen.getByTestId('app-header-file-name')).toHaveTextContent(
            createdName
          )
        })
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  it.each(['file rename', 'folder rename', 'folder drag'])(
    'keeps the active editor and Files sidebar in sync after a %s',
    async (action) => {
      const root = await mkdtemp(join(tmpdir(), 'project-sidebar-'))
      try {
        const folder = { name: 'parts', path: join(root, 'parts') }
        const target = {
          name: 'target',
          path: join(root, 'target'),
          children: [],
        }
        const part = {
          name: 'part.txt',
          path: join(folder.path, 'part.txt'),
          children: null,
        }
        const entry = { ...folder, children: [part] }
        await mkdir(folder.path)
        await mkdir(target.path)
        await writeFile(part.path, 'original')
        const projects = services.required(projectSessionService)
        const session = projects.openProject({
          contents: {
            name: basename(root),
            path: root,
            children: [entry, target],
          },
          metadata: { title: 'Bracket', readWriteAccess: true },
        })
        const editors = services.required(editorsService)
        const editor = requireSuccess(editors.openEditor(part.path, 'original'))
        const view = requireSuccess(editors.createAreaGroup(editor))
        editors.revealArea(view.id)
        editor.dispatch({ selection: { anchor: 3 } })
        await renderFilesPane(session)
        const pane = within(
          await screen.findByRole('region', { name: 'Project Files' })
        )
        const fileRename = action === 'file rename'
        const destination = fileRename
          ? join(folder.path, 'renamed.txt')
          : action === 'folder rename'
            ? join(root, 'renamed', part.name)
            : join(target.path, folder.name, part.name)
        const folderRow = await pane.findByRole('treeitem', {
          name: folder.name,
        })
        if (action === 'folder drag') {
          const dataTransfer = new DataTransfer()
          dataTransfer.setData(
            FILE_EXPLORER_DRAG_TYPE,
            JSON.stringify({
              ...entry,
              parentPath: root,
            })
          )
          fireEvent.drop(pane.getByRole('treeitem', { name: /target/ }), {
            dataTransfer,
          })
        } else {
          if (fileRename && folderRow.getAttribute('aria-expanded') !== 'true')
            fireEvent.click(folderRow)
          const row = fileRename
            ? await pane.findByRole('treeitem', { name: part.name })
            : folderRow
          fireEvent.contextMenu(row)
          fireEvent.click(await screen.findByTestId('context-menu-rename'))
          const field = pane.getByRole('textbox')
          fireEvent.change(field, {
            target: { value: fileRename ? 'renamed.txt' : 'renamed' },
          })
          fireEvent.keyUp(field, { key: 'Enter' })
        }
        await vi.waitFor(() => {
          expect(projects.listFiles().map(({ path }) => path)).toEqual([
            destination,
          ])
          expect(editor.src.peek()).toBe(destination)
        })
        expect(
          await pane.findByText(
            fileRename
              ? 'renamed.txt'
              : action === 'folder rename'
                ? 'renamed'
                : 'parts'
          )
        ).toBeVisible()
        expect(editors.areaGroups.peek()).toContain(view)
        expect(editor.state.selection.main.anchor).toBe(3)
        expect(await readDisk(destination, 'utf8')).toBe('original')
        await expect(stat(part.path)).rejects.toHaveProperty('code', 'ENOENT')
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  it.each(['succeeds', 'fails'])(
    'protects descendant editors while a sidebar deletion %s',
    async (outcome) => {
      const root = await mkdtemp(join(tmpdir(), 'project-sidebar-delete-'))
      const saveGate = Promise.withResolvers<undefined>()
      const deleteGate = Promise.withResolvers<undefined>()
      const redoGate = Promise.withResolvers<undefined>()
      try {
        const folder = join(root, 'parts')
        const notes = join(folder, 'nested', 'notes.txt')
        const other = join(root, 'other.txt')
        await mkdir(join(folder, 'nested'), { recursive: true })
        await writeFile(notes, 'before')
        await writeFile(other, 'unrelated')
        const saveFile = vi.fn(async (src: string, contents: string) => {
          await saveGate.promise
          await testFileOperations.writeFile(src, contents)
          return undefined
        })
        await services.replace(menuEntries, [
          saveExtension,
          contribute(editorOnSaveFacet, () => ({
            id: 'test-sidebar-deletion-save',
            matches: '*' as const,
            onSave: ({ src, contents }) => saveFile(src, contents),
          })),
        ])
        const projects = services.required(projectSessionService)
        const session = projects.openProject({
          contents: await getProjectContents(testFileOperations, root),
          metadata: { title: 'Bracket', readWriteAccess: true },
        })
        const history = services
          .required(projectHistoryService)
          .forSession(session)
        const saving = services.required(editorSaveService)
        const editors = services.required(editorsService)
        const editor = requireSuccess(editors.openEditor(notes, 'before'))
        const otherEditor = requireSuccess(
          editors.openEditor(other, 'unrelated')
        )
        editors.revealArea(requireSuccess(editors.createAreaGroup(editor)).id)
        const code = codeSurface(editors, editor)
        const append = (surface: typeof code, insert: string) =>
          surface.dispatch({
            changes: { from: surface.state.doc.length, insert },
          })
        const expectEditBlocked = (surface: typeof code, contents: string) => {
          act(() => append(surface, ' late'))
          expect(surface.state.doc.toString()).toBe(contents)
          expect(surface.contentDOM).toHaveAttribute('contenteditable', 'false')
        }
        append(code, ' saved')
        expect(saving.state(editor).peek().dirty).toBe(true)

        const removeWithSnapshot = vi.fn(async (path: string) => {
          await deleteGate.promise
          if (outcome === 'fails') {
            return Promise.reject(new Error('Deletion failed'))
          }
          return testFileOperations.removeWithSnapshot(path)
        })
        const replayDeletion = vi.fn<typeof testFileOperations.replayDeletion>(
          async (snapshot, restore) => {
            if (!restore) {
              await redoGate.promise
            }
            await testFileOperations.replayDeletion(snapshot, restore)
          }
        )
        vi.spyOn(operations, 'removeWithSnapshot').mockImplementation(
          removeWithSnapshot
        )
        vi.spyOn(operations, 'replayDeletion').mockImplementation(
          replayDeletion
        )
        await renderFilesPane(session)
        fireEvent.contextMenu(
          await screen.findByRole('treeitem', { name: 'parts' })
        )
        fireEvent.click(await screen.findByTestId('context-menu-delete'))
        fireEvent.click(await screen.findByTestId('delete-confirmation'))

        await vi.waitFor(() =>
          expect(saveFile).toHaveBeenCalledWith(notes, 'before saved')
        )
        expectEditBlocked(code, 'before saved')
        expect(editor.contents.peek()).toBe('before saved')
        expect(otherEditor.readOnly.peek()).toBe(false)

        await act(async () => saveGate.resolve(undefined))
        await vi.waitFor(() =>
          expect(removeWithSnapshot).toHaveBeenCalledWith(folder)
        )
        expect(screen.queryByRole('dialog')).toBeNull()
        expectEditBlocked(code, 'before saved')
        expect(editor.contents.peek()).toBe('before saved')

        await act(async () => deleteGate.resolve(undefined))
        if (outcome === 'fails') {
          await vi.waitFor(() =>
            expect(code.contentDOM).toHaveAttribute('contenteditable', 'true')
          )
          act(() => append(code, ' after failure'))
          expect(editor.contents.peek()).toBe('before saved after failure')
          expect(saving.state(editor).peek().dirty).toBe(true)
          expect(await readDisk(notes, 'utf8')).toBe('before saved')
          return
        }

        await vi.waitFor(() => expect(editor.signal.aborted).toBe(true))
        expect(editors.editors.peek()).toContain(otherEditor)
        await act(async () => {
          expect(await history.run('undo')).toBe(true)
        })
        const contents = await readDisk(notes, 'utf8')
        expect(contents).toBe('before saved')
        const restored = requireSuccess(editors.openEditor(notes, contents))
        const restoredCode = codeSurface(editors, restored)

        await act(async () => {
          const redo = history.run('redo')
          try {
            await vi.waitFor(() =>
              expect(replayDeletion).toHaveBeenLastCalledWith(
                expect.anything(),
                false
              )
            )
            expectEditBlocked(restoredCode, contents)
            expect(restored.contents.peek()).toBe(contents)
          } finally {
            redoGate.resolve(undefined)
            expect(await redo).toBe(true)
          }
        })
        expect(restored.signal.aborted).toBe(true)
        await expect(stat(notes)).rejects.toHaveProperty('code', 'ENOENT')
        await act(async () => {
          expect(await history.run('undo')).toBe(true)
        })
        expect(await readDisk(notes, 'utf8')).toBe(contents)
      } finally {
        saveGate.resolve(undefined)
        deleteGate.resolve(undefined)
        redoGate.resolve(undefined)
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  it('collapses Project Files from its header and reopens it', async () => {
    const user = userEvent.setup()
    const session = openProject('Bracket')
    render(
      <TestNavigation>
        <ProjectShell inputs={inputs()} session={session} />
      </TestNavigation>
    )
    const files = await screen.findByRole('region', { name: 'Project Files' })
    await user.click(
      within(files).getByRole('button', { name: 'Collapse Project Files' })
    )
    expect(files).not.toBeInTheDocument()
    await user.click(
      screen.getByRole('button', { name: 'Expand Project Files' })
    )
    expect(screen.getByRole('region', { name: 'Project Files' })).toBeVisible()
    localStorage.removeItem('zds.workspace.project')
  })

  it('disables sidebar writes while offline and restores them on reconnect', async () => {
    const session = services.required(projectSessionService).openProject({
      contents: {
        name: 'Bracket',
        path: '/projects/Bracket',
        children: [
          {
            name: 'main.kcl',
            path: '/projects/Bracket/main.kcl',
            children: null,
          },
        ],
      },
      metadata: { title: 'Bracket', readWriteAccess: true },
    })
    const writeAvailability = signal<ProjectWriteAvailability>({
      writable: true,
    })
    const storage: ProjectStorage = {
      root: session.project.peek().contents.path,
      writeAvailability,
      externalChanges: 'snapshot',
      createMissingEntrypoint: false,
      watch: vi.fn(),
      batch: vi.fn(),
      refresh: vi.fn(),
      retry: vi.fn(),
      editorChanged: vi.fn(),
      removeWithHistory: vi.fn(),
      writeThumbnail: vi.fn(),
    }
    await renderFilesPane(session, storage)
    const pane = within(
      await screen.findByRole('region', { name: 'Project Files' })
    )
    const file = await pane.findByRole('treeitem', { name: 'main.kcl' })
    const user = userEvent.setup()
    await user.click(
      await pane.findByRole('button', { name: 'Project Files menu' })
    )
    const newFile = await screen.findByRole('menuitem', { name: 'New file' })
    const newFolder = screen.getByRole('menuitem', { name: 'New folder' })
    expect(newFile).toBeEnabled()
    expect(newFolder).toBeEnabled()
    await act(async () => {
      writeAvailability.value = { writable: false, reason: 'Offline' }
    })
    expect(newFile).toBeDisabled()
    expect(newFolder).toBeDisabled()
    expect(file).toHaveAttribute('draggable', 'false')
    await act(async () => {
      writeAvailability.value = { writable: true }
    })
    expect(newFile).toBeEnabled()
    expect(newFolder).toBeEnabled()
    expect(file).toHaveAttribute('draggable', 'true')
  })

  it('moves the configured entrypoint with its containing directory', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sidebar-entrypoint-'))
    try {
      const settings = join(root, 'project.toml')
      await mkdir(join(root, 'parts'))
      await writeFile(join(root, 'parts', 'part.kcl'), 'x = 1')
      await writeFile(
        settings,
        'title = "Bracket"\ndefault_file = "parts/part.kcl"\n'
      )
      const projects = services.required(projectSessionService)
      const session = projects.openProject({
        contents: await getProjectContents(testFileOperations, root),
        metadata: {
          title: 'Bracket',
          defaultFile: 'parts/part.kcl',
          readWriteAccess: true,
        },
      })
      const pane = createProjectPaneFiles(
        session,
        projects,
        services.required(editorsService),
        testFileOperations,
        createEditorSave(() => []).service
      )
      const release = projects.retain(session)
      if (release instanceof Error) throw release
      const selected = openProject('Plate')
      await pane.rename(join(root, 'parts'), join(root, 'components'))
      expect(projects.currentSession.peek()).toBe(selected)
      expect(selected.project.peek().metadata.defaultFile).toBeUndefined()
      release()
      expect(session.project.peek().metadata.defaultFile).toBe(
        'components/part.kcl'
      )
      expect(await readDisk(settings, 'utf8')).toContain(
        'default_file = "components/part.kcl"'
      )
      expect(await readDisk(join(root, 'components', 'part.kcl'), 'utf8')).toBe(
        'x = 1'
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('keeps a newly created folder when an earlier sidebar refresh finishes last', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sidebar-refresh-'))
    try {
      const projects = services.required(projectSessionService)
      const session = projects.openProject({
        contents: await getProjectContents(testFileOperations, root),
        metadata: { title: 'Bracket', readWriteAccess: true },
      })
      const started = Promise.withResolvers<undefined>()
      const release = Promise.withResolvers<undefined>()
      const readDirectory = vi
        .fn(testFileOperations.readDirectory)
        .mockImplementationOnce(async (path) => {
          const oldEntries = await testFileOperations.readDirectory(path)
          started.resolve(undefined)
          await release.promise
          return oldEntries
        })
      const pane = createProjectPaneFiles(
        session,
        projects,
        services.required(editorsService),
        { ...testFileOperations, readDirectory }
      )
      const manual = pane.refresh()
      await started.promise
      await mkdir(join(root, 'parts'))
      await pane.refresh()
      release.resolve(undefined)
      await manual
      expect(
        session.project.peek().contents.children.map(({ name }) => name)
      ).toEqual(['parts'])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  async function renderCloudVersion(versionId: string) {
    await services.replace(menuEntries, [workspaces, versionControl])
    const { contents, metadata } = createSession('Bracket').project.peek()
    const session = services.required(projectSessionService).openProject({
      contents,
      metadata,
      version: {
        origin: { type: 'cloud', projectId: 'bracket' },
        versionId,
        label: versionId,
        caseSensitive: true,
        signal: new AbortController().signal,
      },
    })
    await renderFilesPane(
      session,
      undefined,
      `/project/bracket?version=${versionId}`
    )
  }

  it('links the Aquarium badge to the published model', async () => {
    await renderCloudVersion('aquarium')
    const link = screen.getByRole('link', { name: '@aquarium' })
    expect(link).toHaveAttribute('href', withSiteBaseURL('/aquarium/bracket'))
    expect(link).toHaveAttribute('target', '_blank')
  })

  it('reveals version history from the cloud revision badge', async () => {
    await renderCloudVersion('v1')
    fireEvent.click(screen.getByRole('button', { name: '@v1' }))
    expect(
      await screen.findByRole('region', { name: 'Version history' })
    ).toBeVisible()
  })

  it('disables sidebar file changes and still opens files in a view-only project', async () => {
    const session = openProject('Bracket', [
      { name: 'main.kcl', path: '/projects/Bracket/main.kcl', children: null },
      { name: 'parts', path: '/projects/Bracket/parts', children: [] },
    ])
    await renderFilesPane(session)
    expect(screen.getByText('View-only')).toBeVisible()
    const pane = within(
      await screen.findByRole('region', { name: 'Project Files' })
    )
    const user = userEvent.setup()
    await user.click(
      await pane.findByRole('button', { name: 'Project Files menu' })
    )
    expect(
      await screen.findByRole('menuitem', { name: 'New file' })
    ).toBeDisabled()
    expect(screen.getByRole('menuitem', { name: 'New folder' })).toBeDisabled()
    await user.keyboard('{Escape}')

    const file = await pane.findByRole('treeitem', { name: 'main.kcl' })
    expect(file).toHaveAttribute('draggable', 'false')
    fireEvent.click(file)
    await vi.waitFor(() => {
      expect(screen.getByTestId('app-header-file-name')).toHaveTextContent(
        'main.kcl'
      )
    })
    const files = within(
      await screen.findByRole('region', { name: 'Project Files' })
    )
    fireEvent.contextMenu(
      await files.findByRole('treeitem', { name: 'main.kcl' })
    )
    fireEvent.click(await screen.findByTestId('context-menu-copy'))

    const folder = files.getByRole('treeitem', { name: 'parts' })
    fireEvent.contextMenu(folder)
    const nestedCreate = await screen.findByTestId('context-menu-create-file')
    expect(nestedCreate).toBeDisabled()
    expect(screen.getByTestId('context-menu-rename')).toBeDisabled()
    expect(screen.getByTestId('context-menu-delete')).toBeDisabled()
    expect(screen.getByTestId('context-menu-paste')).toBeDisabled()
  })

  it('shows the captured project without reading or writing files', async () => {
    const session = openProject('Bracket', [
      {
        name: 'main.kcl',
        path: '/projects/Bracket/main.kcl',
        children: null,
      },
      {
        name: 'parts',
        path: '/projects/Bracket/parts',
        children: [],
      },
    ])
    const read = vi.spyOn(session.files, 'read')
    const write = vi.spyOn(session.files, 'write')
    render(
      <TestNavigation>
        <ProjectShell inputs={inputs()} session={session} />
      </TestNavigation>
    )
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'Bracket',
      })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('region', { name: 'Workspace status' })
    ).not.toHaveTextContent('/projects/Bracket')
    expect(screen.getByText('View-only')).toBeInTheDocument()
    expect(
      within(screen.getByTestId('app-header')).queryByTestId('help-button')
    ).toBeNull()
    expect(screen.queryByTestId('settings-link')).not.toBeInTheDocument()
    expect(screen.queryByText('Legacy scene control')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('user-sidebar-toggle'))
    expect(screen.getByRole('link', { name: 'KCL docs' })).toBeVisible()
    expect(screen.getByRole('link', { name: 'KCL code samples' })).toBeVisible()
    expect(
      screen.getByRole('link', { name: 'Report a bug' })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('link', {
        name: 'Projects',
      })
    ).toHaveAttribute('href', '/')
    expect(read).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
    expect(readFile).not.toHaveBeenCalled()
  })
  it('keeps tab commands available without claiming browser shortcuts', async () => {
    vi.spyOn(desktop, 'isDesktop').mockReturnValue(false)
    services.required(routerService).commit({
      pathname: '/home',
      search: '',
      hash: '',
      state: null,
      key: 'home',
    })
    expect(services.get(commandsFacet).map((command) => command.id)).toEqual(
      expect.arrayContaining([
        'workspaces.newTab',
        'workspaces.closeTab',
        'workspaces.closeAll',
      ])
    )
    for (const chord of ['mod+t', 'mod+w', 'mod+shift+w']) {
      expect(
        matchKeymapKeystrokes(services.get(keymapFacet), [], [chord])
      ).toEqual({ type: 'none' })
    }
  })
  function installLibrarySettings() {
    services.required(settingsService).current.value.app.libraries =
      new Setting<ProjectLibrarySetting[]>({
        defaultValue: [],
        validate: () => true,
      })
  }
  async function installGlobalWorkspaces() {
    installLibrarySettings()
    await services.replace(menuEntries, [
      workspaces,
      designAreas,
      viewer,
      ...[
        ['kcl.feature-tree', 'Feature Tree'],
        ['kcl.named-views', 'Named Views'],
      ].map(([id, label]) =>
        contribute(workspaceAreasFacet, () => ({
          id,
          label,
          scope: 'file' as const,
          matches: () => false,
          bind: () => () => null,
          Unbound: () => <p>Choose a model</p>,
        }))
      ),
    ])
  }
  function PersonalWorkspaces() {
    const settings = services.required(settingsService).current.value
    const field = settings.layout.workspaces
    return (
      <WorkspaceSettings
        registry={services}
        value={field.currentSignal.value}
        updateValue={(value) => {
          field.user = value
        }}
        settingsContext={settings}
        settingsLevel="user"
        category="layout"
        settingName="workspaces"
      />
    )
  }
  function Home() {
    return <WorkspaceRoute inputs={inputs()} />
  }
  function createFileRouter(
    session: OpenProjectSession,
    initialEntry: string | Partial<Entry>
  ) {
    return testNavigation(
      [
        {
          scope: projectScope,
          element: <ProjectShell inputs={inputs()} session={session} />,
        },
      ],
      {
        initialEntries: [initialEntry],
        loadProject: (_, input) => loadRouteEditor(session, input),
      }
    )
  }
  it('disconnects a global route for a different scope with the same ID and reconnects on reinstall', async () => {
    const router = testNavigation([{ scope: globalScope, element: <Home /> }], {
      initialEntries: ['/home?workspace=design'],
    })
    render(
      <TestView service={services.required(routerService)} router={router} />
    )
    const previous = services.required(workspaceTabsService)
    await waitFor(() =>
      expect(previous.selection.value?.workspace.id).toBe('design')
    )
    const unrelated = vi.fn(() =>
      projectWorkspaceController(inputs(), undefined)
    )
    await act(() =>
      services.replace(tabRegistration, [
        registerScope({ ...globalScope }, () => {}, unrelated),
      ])
    )
    expect(previous.selection.value).toBeUndefined()
    expect(unrelated).not.toHaveBeenCalled()
    expect(screen.queryByTestId('app-header')).toBeNull()
    await act(() => services.replace(tabRegistration, [workspaces]))
    const current = services.required(workspaceTabsService)
    expect(current).not.toBe(previous)
    await waitFor(() =>
      expect(current.selection.value?.workspace.id).toBe('design')
    )
    expect(previous.selection.value).toBeUndefined()
    router.dispose()
  })
  it('reveals the quote form in the same project tab without replaying earlier launches', async ({
    onTestFinished,
  }) => {
    await services.replace(menuEntries, [manufacture, modelingArea])
    const session = openProject('Bracket', [
      { name: 'main.kcl', path: '/projects/Bracket/main.kcl', children: null },
      {
        name: 'drawing.pdf',
        path: '/projects/Bracket/drawing.pdf',
        children: null,
      },
    ])
    const path = '/local/%2Fprojects%2FBracket'
    const model = path + '?file=main.kcl&workspace='
    const drawing = path + '?file=drawing.pdf&workspace='
    const router = createFileRouter(session, model + 'modeling')
    onTestFinished(() => router.dispose())
    render(
      <TestView service={services.required(routerService)} router={router} />
    )
    const tabs = services.required(workspaceTabsService)
    await waitFor(() =>
      expect(tabs.selection.peek()?.workspace.id).toBe('modeling')
    )
    const tab = tabs.activeId.peek()
    if (!tab) throw new Error('Missing project tab')
    const start = (workspace: string) =>
      act(async () => {
        await tabs.selection.peek()?.select(workspace, 'manufacturing')
      })
    const current = () => router.entry.pathname + router.entry.search
    await start('manufacture')
    const jobs = await screen.findByTestId('area-manufacturing')
    const layout = tabs.selection.peek()?.arrangement
    if (!layout) throw new Error('Missing Manufacture layout')
    const before = layout.get()
    fireEvent.click(
      await within(jobs).findByRole('button', { name: 'Submit a New Job' })
    )
    expect(
      await within(jobs).findByRole('button', { name: 'All jobs' })
    ).toBeVisible()
    expect(layout.get()).toBe(before)
    expect(current()).toBe(model + 'manufacture')
    expect(tabs.activeId.peek()).toBe(tab)
    fireEvent.click(
      screen.getByRole('button', { name: 'Collapse Manufacturing' })
    )
    await act(() => router.navigate(-1))
    expect(current()).toBe(model + 'modeling')
    await act(() => router.navigate(1))
    expect(
      await screen.findByRole('button', { name: 'Expand Manufacturing' })
    ).toBeVisible()
    await start('manufacture')
    expect(
      await screen.findByRole('button', { name: 'All jobs' })
    ).toBeVisible()

    act(() =>
      tabs.selection.peek()?.openFile?.('/projects/Bracket/drawing.pdf')
    )
    await waitFor(() => expect(current()).toBe(drawing + 'manufacture'))
    await act(() =>
      router.navigate(drawing + 'code', { state: workspaceTabHistory(tab) })
    )
    await start('manufacture')
    expect(
      await screen.findByRole('button', { name: 'All jobs' })
    ).toBeVisible()
    expect(current()).toBe(drawing + 'manufacture')
    expect(tabs.activeId.peek()).toBe(tab)

    const job = '&job=26ff3cf1-6ba5-4794-a7b6-6b0780f076de'
    await act(() =>
      router.navigate(drawing + 'manufacture' + job, {
        state: workspaceTabHistory(tab),
      })
    )
    act(() => tabs.selection.peek()?.openFile?.('/projects/Bracket/main.kcl'))
    await waitFor(() => expect(current()).toBe(model + 'manufacture'))
    expect(tabs.items.peek().find((item) => item.id === tab)?.href).toBe(
      current()
    )
  })
  it('keeps one shell from Home through global Manufacture, project selection and locked file focus', async ({
    onTestFinished,
  }) => {
    const root = await mkdtemp(join(tmpdir(), 'manufacture-tab-'))
    onTestFinished(() => rm(root, { recursive: true, force: true }))
    await writeFile(join(root, 'main.kcl'), '// first')
    await writeFile(join(root, 'other.kcl'), '// second')
    const read = readFile.mockImplementation((path) =>
      testFileOperations.readFile(path)
    )
    onTestFinished(() => {
      read.mockReset()
    })
    await services.replace(fileInputs, [
      provideWasmPromise(() =>
        Promise.resolve({
          import_file_extensions: () => [],
        } as unknown as ModuleType)
      ),
    ])
    await services.replace(menuEntries, [
      manufacture,
      contribute(workspaceAreasFacet, () => ({
        id: 'viewer',
        label: '3D Viewer',
        icon: 'model' as const,
        scope: 'file' as const,
        Unbound: () => <div>Choose a file</div>,
        matches: () => true,
        independentSurface: true,
        bind:
          () =>
          ({ editor, workspaceRole }) => (
            <div data-role={workspaceRole}>
              Bound viewer {editor.contents.peek()}
            </div>
          ),
      })),
    ])
    const projects = services.required(projectSessionService)
    const project = {
      contents: await getProjectContents(testFileOperations, root),
      metadata: {
        title: 'Bracket',
        readWriteAccess: true,
        defaultFile: 'main.kcl',
      },
    }
    const loader = () => projects.openProject(project, { reuse: true })
    const shell = inputs()
    const router = testNavigation(
      [
        ...createWorkspaceRoutes({
          inputs: shell,
          global: {
            settings: null,
          },
        }),
      ],
      { loadProject: loader, initialEntries: ['/home'] }
    )
    onTestFinished(() => router.dispose())
    render(
      <TestView service={services.required(routerService)} router={router} />
    )
    const appRow = await screen.findByTestId('app-header')
    const workspaceRow = screen.getByRole('region', {
      name: 'Workspace status',
    })
    expect(await within(workspaceRow).findByText('Global')).toBeVisible()
    const tabs = services.required(workspaceTabsService)
    await act(() => tabs.selection.peek()?.select('manufacture'))
    await screen.findByRole('button', { name: 'Submit a New Job' })
    expect(screen.queryByRole('region', { name: 'Project Files' })).toBeNull()
    expect(await screen.findByText('Choose a file')).toBeVisible()
    expect(screen.getByTestId('app-header')).toBe(appRow)
    expect(screen.getByRole('region', { name: 'Workspace status' })).toBe(
      workspaceRow
    )
    expect(within(workspaceRow).getByText('Global')).toBeVisible()
    expect(screen.queryByTestId('app-header-undo-redo')).toBeNull()
    const id = tabs.activeId.peek()
    const layout = tabs.selection.peek()?.arrangement
    if (!layout) throw new Error('Expected Manufacture')
    act(() => layout.set(removeArea(layout.get(), 'manufacturing')))
    await act(() => tabs.selectProject({ localProjectPath: root }))
    const file = (name: string) => screen.findByRole('treeitem', { name })
    const main = await file('main.kcl')
    expect(await screen.findByText('Choose a file')).toBeVisible()
    const status = screen.getByRole('region', { name: 'Workspace status' })
    expect(screen.getByTestId('app-header')).toBe(appRow)
    expect(status).toBe(workspaceRow)
    expect(within(status).getByText('Bracket')).toBeVisible()
    expect(leaves(layout.get()).map((a) => a.areaId)).toEqual([
      'cad',
      'files',
      'viewer',
    ])
    expect(
      await within(status).findByTestId('app-header-undo-redo')
    ).toBeVisible()
    expect(tabs.items.peek()).toMatchObject([{ id, scope: 'project' }])
    const header = within(screen.getByTestId('app-header'))
    expect(header.queryByText(/project overview/i)).toBeNull()
    expect(await header.findByRole('heading', { name: 'Bracket' })).toHaveClass(
      'sr-only'
    )
    expect(tabs.selection.peek()?.arrangement).toBe(layout)
    const viewer = (index = 0) =>
      within(screen.getAllByRole('region', { name: '3D Viewer' })[index])
    expect(viewer().queryByText('main.kcl')).toBeNull()
    await userEvent.click(main)
    expect(await screen.findByText('Bound viewer // first')).toBeVisible()
    expect(within(status).getByText('main.kcl')).toBeVisible()
    expect(within(status).getByText('Bracket')).toBeVisible()
    expect(viewer().getByText('main.kcl').closest('header')).toBeVisible()
    expect(leaves(layout.get()).map((a) => a.areaId)).toEqual([
      'cad',
      'files',
      'viewer',
    ])
    const editors = services.required(editorsService)
    const original = editors.editors
      .peek()
      .find((item) => item.src.peek() === join(root, 'main.kcl'))
    if (!original) throw new Error('Expected main.kcl to be open')
    const placedViewer = leaves(layout.get()).find((a) => a.areaId === 'viewer')
    if (!placedViewer) throw new Error('Expected viewer placement')
    act(() => layout.set(removeArea(layout.get(), placedViewer.id)))
    expect(screen.queryByRole('region', { name: '3D Viewer' })).toBeNull()
    act(() => original.dispatch({ changes: { from: 0, insert: '// edit ' } }))
    expect(screen.queryByRole('region', { name: '3D Viewer' })).toBeNull()
    await userEvent.click(await file('other.kcl'))
    expect(await screen.findByText('Bound viewer // second')).toBeVisible()
    await userEvent.click(await file('main.kcl'))
    expect(
      await screen.findByText('Bound viewer // edit // first')
    ).toBeVisible()
    expect(
      within(screen.getByRole('region', { name: 'Project Files' })).queryByRole(
        'button',
        { name: 'Lock to this file' }
      )
    ).toBeNull()
    await userEvent.click(
      viewer().getByRole('button', { name: 'Lock to this file' })
    )
    expect(
      viewer().getByRole('button', { name: 'Unlock and follow selected file' })
    ).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(await file('other.kcl'))
    await waitFor(() =>
      expect(tabs.items.peek()).toMatchObject([
        { id, scope: 'project', file: 'other.kcl' },
      ])
    )
    expect(viewer().getByText('main.kcl')).toBeVisible()
    expect(viewer().getByText(/Bound viewer .*first/)).toBeVisible()
    const visit = router.entry
    await userEvent.click(viewer().getByText(/Bound viewer .*first/))
    expect(router.entry).toBe(visit)
    expect(within(status).getByText('other.kcl')).toBeVisible()
    expect(tabs.activeId.peek()).toBe(id)
    fireEvent.contextMenu(viewer().getByText('main.kcl'))
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Duplicate to right' })
    )
    expect(viewer(1).getByText('main.kcl')).toBeVisible()
    await userEvent.click(
      viewer().getByRole('button', { name: 'Unlock and follow selected file' })
    )
    expect(await viewer().findByText('Bound viewer // second')).toBeVisible()
    expect(await viewer().findByText('other.kcl')).toBeVisible()
    expect(viewer().queryByText('main.kcl')).toBeNull()
    expect(viewer(1).getByText(/Bound viewer .*first/)).toBeVisible()
    expect(viewer(1).getByText('main.kcl')).toBeVisible()
    await userEvent.click(await file('main.kcl'))
    await waitFor(() =>
      expect(tabs.items.peek()).toMatchObject([
        { id, scope: 'project', file: 'main.kcl' },
      ])
    )
    expect(tabs.selection.peek()?.arrangement).toBe(layout)
    expect(
      leaves(layout.get()).some((item) => item.id === 'manufacturing')
    ).toBe(false)
    expect(tabs.presentation(id!, original.id)?.editor).toBe(original)
    expect(original.contents.peek()).toBe('// edit // first')

    const roles = () =>
      [0, 1].map((i) =>
        viewer(i)
          .getByText(/Bound viewer/)
          .getAttribute('data-role')
      )
    expect(roles()).toEqual(['primary', 'additional'])
    await userEvent.click(
      viewer().getByRole('button', { name: 'Lock to this file' })
    )
    await userEvent.click(
      viewer(1).getByRole('button', { name: 'Unlock and follow selected file' })
    )
    await userEvent.click(await file('other.kcl'))
    expect(await viewer(1).findByText('Bound viewer // second')).toBeVisible()
    expect(viewer().getByText(/Bound viewer .*first/)).toBeVisible()
    expect(roles()).toEqual(['additional', 'primary'])
    await userEvent.click(await file('main.kcl'))
    expect(await viewer(1).findByText(/Bound viewer .*first/)).toBeVisible()
    expect(roles()).toEqual(['primary', 'additional'])

    // Retaining the project elsewhere must grant no controls to global Manufacture.
    await act(() => tabs.openGlobal('manufacture'))
    expect(await within(status).findByText('Global')).toBeVisible()
    expect(screen.getByTestId('app-header')).toBe(appRow)
    expect(screen.queryByTestId('app-header-undo-redo')).toBeNull()
    expect(screen.queryByTestId('project-sidebar-toggle')).toBeNull()
    expect(tabs.presentation(id!, original.id)?.editor).toBe(original)
    expect(original.contents.peek()).toBe('// edit // first')
  })
  it('opens a legacy project job link and restores details over a new quote on Back', async ({
    onTestFinished,
  }) => {
    const id = '26ff3cf1-6ba5-4794-a7b6-6b0780f076de'
    const job = { id, status: 'new' }
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input) =>
        Response.json(String(input).endsWith(id) ? { job } : { items: [job] })
      )
    )
    signedIn.value = true
    await services.replace(menuEntries, [manufacture])
    const router = testNavigation([{ scope: globalScope, element: <Home /> }], {
      initialEntries: [
        '/project/old?workspace=manufacture&file=pin.kcl&version=abc&job=' + id,
      ],
    })
    onTestFinished(() => router.dispose())
    render(
      <TestView service={services.required(routerService)} router={router} />
    )
    expect(
      await within(await screen.findByTestId('area-manufacturing')).findByText(
        'Job 26ff3cf1'
      )
    ).toBeVisible()
    expect(router.entry.pathname).toBe('/home')
    expect(router.entry.search).toBe('?workspace=manufacture&job=' + id)
    fireEvent.click(screen.getByRole('button', { name: 'All jobs' }))
    fireEvent.click(
      await screen.findByRole('button', { name: 'Submit a New Job' })
    )
    await screen.findByRole('button', { name: 'All jobs' })
    const state = services.required(factoryService).peek()
    if (!('account' in state)) throw new Error('Expected a signed-in account')
    const draft = state.account.draft.peek()
    expect(state.view.target.peek()).toBeDefined()
    await act(() => router.navigate(-1))
    expect(
      await within(await screen.findByTestId('area-manufacturing')).findByText(
        'Job 26ff3cf1'
      )
    ).toBeVisible()
    expect(state.view.target.peek()).toBeUndefined()
    expect(state.account.draft.peek()).toBe(draft)
  })
  it.for(['global', 'project'])(
    'uses the initiating jobs pane during a revision in a %s tab',
    async (scope, { onTestFinished }) => {
      const job = {
        id: '26ff3cf1-6ba5-4794-a7b6-6b0780f076de',
        status: 'new',
        current_version_id: 'one',
      }
      const model = {
        path: 'pin.kcl',
        project_version_id: 'model',
        quantity: 1,
        material: 'Aluminum',
        finish: 'Anodized',
      }
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input) =>
          Response.json(
            String(input).endsWith(job.id)
              ? {
                  job,
                  project_id: '75869391-7e44-41a5-9064-16cfb0d6147a',
                  current_version: {
                    id: 'one',
                    submitted_inputs: { parts: [model] },
                  },
                }
              : { items: [job] }
          )
        )
      )
      signedIn.value = true
      await services.replace(menuEntries, [manufacture])
      const session = openProject('Bracket', [
        {
          name: 'main.kcl',
          path: '/projects/Bracket/main.kcl',
          children: null,
        },
      ])
      const router = testNavigation(
        [
          { scope: globalScope, element: <Home /> },
          {
            scope: projectScope,
            element: (
              <>
                <ProjectShell inputs={inputs()} session={session} />
              </>
            ),
          },
        ],
        {
          initialEntries: [
            scope === 'global'
              ? '/home?workspace=manufacture'
              : '/local/%2Fprojects%2FBracket?file=main.kcl&workspace=manufacture',
          ],
        }
      )
      onTestFinished(() => router.dispose())
      render(
        <TestView service={services.required(routerService)} router={router} />
      )
      fireEvent.click(await screen.findByRole('button', { name: /26ff3cf1/ }))
      fireEvent.click(
        await screen.findByRole('button', { name: 'View Job Details' })
      )
      // A tab refresh can happen while the URL still points at the job.
      const tabs = services.required(workspaceTabsService)
      const { view } = services.required(factoryService).peek()
      const stop = view.target.subscribe((target) => {
        if (!target) return
        const tab = selectedTab(tabs)
        if (tab?.scope !== 'global') return
        const { href, id, resource } = tab
        tabs.visitHome(href, id, undefined, 'Quote', false, resource)
      })
      fireEvent.click(await screen.findByRole('button', { name: 'Revise job' }))
      stop()
      await screen.findByRole('button', { name: 'Edit pin.kcl' })
      if (scope === 'global') {
        fireEvent.click(screen.getByRole('button', { name: 'New Home tab' }))
        fireEvent.click(await screen.findByRole('button', { name: /26ff3cf1/ }))
        fireEvent.click(
          await screen.findByRole('button', { name: 'View Job Details' })
        )
        await screen.findByRole('button', { name: 'Revise job' })
      }
      fireEvent.click(screen.getByRole('button', { name: 'All jobs' }))
      fireEvent.click(
        await screen.findByRole('button', { name: 'Resume draft' })
      )
      expect(
        await screen.findByRole('button', { name: 'Edit pin.kcl' })
      ).toBeVisible()
      const cancel = screen.getByRole('button', {
        name: 'Discard job revision',
      })
      expect(screen.getByTestId('area-manufacturing')).toContainElement(cancel)
      fireEvent.click(cancel)
      fireEvent.click(
        await screen.findByRole('button', { name: 'Discard revision' })
      )
      expect(await screen.findByTestId('area-manufacturing')).toBeVisible()
      expect(
        await screen.findByRole('button', { name: 'Submit a New Job' })
      ).toBeVisible()
    }
  )
  it('switches only the initiating Manufacturing pane without editing the layout', async ({
    onTestFinished,
  }) => {
    await services.replace(menuEntries, [manufacture])
    const router = testNavigation([{ scope: globalScope, element: <Home /> }], {
      initialEntries: ['/home?workspace=manufacture'],
    })
    onTestFinished(() => router.dispose())
    render(
      <TestView service={services.required(routerService)} router={router} />
    )
    await screen.findByRole('button', { name: 'Submit a New Job' })
    const tabs = services.required(workspaceTabsService)
    const layout = tabs.selection.peek()?.arrangement
    if (!layout) throw new Error('Missing Manufacture layout')
    act(() =>
      layout.set(
        changeType(layout.get(), 'cad', {
          areaId: 'manufacturing',
          scope: 'global',
        })
      )
    )
    const before = layout.get()
    const [first, second] = await screen.findAllByTestId('area-manufacturing')
    fireEvent.click(
      await within(second).findByRole('button', { name: 'Submit a New Job' })
    )
    const back = await within(second).findByRole('button', { name: 'All jobs' })
    expect(
      within(first).getByRole('button', { name: 'Submit a New Job' })
    ).toBeVisible()
    expect(layout.get()).toBe(before)
    fireEvent.click(back)
    expect(
      await within(second).findByRole('button', { name: 'Submit a New Job' })
    ).toBeVisible()
    expect(layout.get()).toBe(before)
  })
  it('keeps import and export shortcuts out of the Modeling header', async () => {
    await services.replace(menuEntries, [
      contribute(workspaceAreasFacet, () => ({
        id: 'kcl.modeling',
        label: 'Modeling',
        scope: 'file' as const,
        matches: () => true,
        bind: () => () => <div>Modeling viewport</div>,
      })),
    ])
    const session = openProject('Bracket', [
      { name: 'main.kcl', path: '/projects/Bracket/main.kcl', children: null },
    ])
    const editors = services.required(editorsService)
    const editor = requireSuccess(
      editors.openEditor('/projects/Bracket/main.kcl', 'part')
    )
    requireSuccess(editors.createAreaGroup(editor))
    const router = testNavigation(
      [
        {
          scope: projectScope,
          element: (
            <>
              <ProjectShell inputs={inputs()} session={session} />
            </>
          ),
        },
      ],
      { initialEntries: ['/local/%2Fprojects%2FBracket?file=main.kcl'] }
    )
    render(
      <TestView service={services.required(routerService)} router={router} />
    )
    const header = within(await screen.findByTestId('app-header-end'))
    expect(await screen.findByDisplayValue('Design')).toBeVisible()
    for (const name of [
      'Add file to project',
      'Export 3D model',
      'Export KCL project',
    ]) {
      expect(header.queryByRole('button', { name })).not.toBeInTheDocument()
    }
    router.dispose()
  })
  it('hides editing controls and drops geometry picks when returning from a Home preview to New project', async ({
    onTestFinished,
  }) => {
    const session = openProject('Bracket', [
      { name: 'main.kcl', path: '/projects/Bracket/main.kcl', children: null },
    ])
    const editors = services.required(editorsService)
    const editor = requireSuccess(
      editors.openEditor('/projects/Bracket/main.kcl', 'part')
    )
    const group = requireSuccess(editors.createAreaGroup(editor))
    const view = modelingTestContext()
    onTestFinished(view.dispose)
    function Preview() {
      return <div>Modeling preview</div>
    }
    await services.replace(menuEntries, [
      workspaces,
      manufacture,
      contribute(workspaceAreasFacet, () => ({
        id: 'kcl.modeling',
        label: 'Modeling',
        scope: 'file' as const,
        matches: () => true,
        bind: (host) => {
          view.context.preview = modelingPreview(host, () =>
            view.context.selection.clear()
          )
          return Preview
        },
      })),
      provide(
        modelingViewContextsService,
        signal(new Map([[group, view.context]]))
      ),
    ])
    const router = testNavigation(
      [
        ...[
          {
            scope: projectScope,
            element: <ProjectShell inputs={inputs()} session={session} />,
          },
          { path: '/home', element: <p>New project</p> },
        ],
      ],
      {
        initialEntries: ['/home'],
      }
    )
    onTestFinished(() => router.dispose())
    render(
      <TestView service={services.required(routerService)} router={router} />
    )
    const tabs = services.required(workspaceTabsService)
    tabs.visitHome('/home', 'home:prompt')
    const { href, state } = chatDestination(
      tabs,
      { kind: 'local', path: '/projects/Bracket' },
      true
    )
    await act(() => router.navigate(href, { state }))
    expect(await screen.findByText('Modeling preview')).toBeVisible()
    const header = within(screen.getByTestId('app-header-end'))
    expect(await screen.findByDisplayValue('Home')).toBeVisible()
    expect(tabs.items.peek()).toMatchObject([
      { id: 'home:prompt', scope: 'project', file: 'main.kcl' },
    ])
    const options = tabs.selection.peek()?.options
    expect(
      options?.filter((option) => option.id === 'manufacture')
    ).toHaveLength(1)
    expect(
      options?.filter((option) => option.label === 'Interface')
    ).toMatchObject([{ id: 'interface-project' }])
    expect(screen.queryByTestId('app-header-undo-redo')).toBeNull()
    expect(header.queryByTestId('project-sidebar-toggle')).toBeNull()
    expect(view.context.preview?.value).toBe(true)
    await act(async () => {
      await view.resource.selection.pick({ clientX: 1, clientY: 0 })
    })
    expect(view.context.selection.items.value).toHaveLength(1)
    await act(async () => {
      await router.navigate('/home')
    })
    expect(screen.getByText('New project')).toBeVisible()
    expect(view.context.preview?.value).toBe(false)
    await act(async () => {
      await router.navigate(-1)
    })
    expect(view.context.preview?.value).toBe(true)
    expect(view.context.selection.items.value).toEqual([])
    await act(async () => {
      await router.navigate('/local/%2Fprojects%2FBracket?workspace=modeling')
    })
    expect(await screen.findByTestId('app-header-undo-redo')).toBeVisible()
    expect(await screen.findByTestId('project-sidebar-toggle')).toBeVisible()
    expect(view.context.preview?.value).toBe(false)
  })
  it('resolves a shared Project Workspace link after its definition arrives', async () => {
    await services.replace(menuEntries, [workspaces])
    readFile.mockResolvedValueOnce(
      new TextEncoder().encode(
        JSON.stringify({
          version: 1,
          defaultVersion: 1,
          id: 'review',
          label: 'Team review',
          defaultScope: 'project',
          layout: {
            kind: 'area',
            id: 'spacer',
            areaId: 'workspace.empty',
            scope: 'global',
            collapsed: false,
          },
        })
      )
    )
    const opening = openProject('Bracket', [
      { name: 'main.kcl', path: '/projects/Bracket/main.kcl', children: null },
      {
        name: 'review.workspace.json',
        path: '/projects/Bracket/review.workspace.json',
        children: null,
      },
    ])
    const router = testNavigation(
      [
        ...createWorkspaceRoutes({
          inputs: inputs(),
        }),
      ],
      {
        loadProject: () => opening,
        initialEntries: [
          '/local/%2Fprojects%2FBracket?workspace=shared.project.review',
        ],
      }
    )
    render(
      <TestView service={services.required(routerService)} router={router} />
    )
    expect(await screen.findByDisplayValue('Team review')).toBeVisible()
    expect(
      await screen.findByRole('region', { name: 'Empty Area' })
    ).toBeVisible()
    expect(router.entry.search).toBe('?workspace=shared.project.review')
    expect(services.required(editorsService).editors.peek()).toHaveLength(0)
    router.dispose()
  })
  it.for([
    { mode: 'rebind', action: 'Submit a New Job', revision: true },
    { mode: 'separate tab', action: 'Submit a New Job', revision: true },
    { mode: 'rebind', action: 'Submit a New Job', revision: false },
    { mode: 'rebind', action: 'Resume draft', revision: false },
    { mode: 'rebind', action: 'Resume draft', revision: true },
    { mode: 'cloud order only', action: 'Resume draft', revision: false },
    { mode: 'same project', action: 'Submit a New Job', revision: false },
    { mode: 'separate tab', action: 'Resume draft', revision: false },
  ])(
    'returns to the draft on $action ($mode, revision: $revision)',
    async ({ mode, action, revision }, { onTestFinished }) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => Response.json({ items: [] }))
      )
      signedIn.value = true
      const editing = revision && action === 'Resume draft'
      const expectedButton = editing
        ? 'Edit plate.kcl'
        : revision
          ? 'Submit revision'
          : 'Confirm and submit'
      const storage = createCloudProjectsServices(noopfs.impl, () => ({
        enabled: true,
        accountId: 'test',
      }))
      onTestFinished(() => storage.dispose())
      await services.replace(menuEntries, [
        manufacture,
        provide(cloudStorageService, {
          ...storage.cloud,
          projects: signal([{ id: 'source' }]),
        }),
      ])
      const state = services.required(factoryService).peek()
      if (!('account' in state))
        throw new Error('Missing Manufacturing account')
      const { account } = state
      vi.spyOn(account, 'catalog').mockResolvedValue({
        materials: ['Aluminum'],
        finishes: ['Anodized'],
        addresses: [],
      })
      const tabs = services.required(workspaceTabsService)
      const projects = services.required(projectSessionService)
      const cloud = (id: string) => {
        const project = createSession(
          'Fixture',
          ['plate.kcl', 'assembly.kcl'].map((name) => ({
            name,
            path: '/projects/Fixture/' + name,
            children: null,
          }))
        ).project.peek()
        project.storage = { type: 'cloud', projectId: id }
        return project
      }
      const source = cloud('source')
      const other = cloud('other')
      const loader = (address: ProjectAddress) =>
        projects.openProject(
          address.type === 'cloud' && address.projectId === 'source'
            ? source
            : other,
          {
            reuse: true,
          }
        )
      const file = revision && mode === 'rebind' ? 'plate.kcl' : 'assembly.kcl'
      const href = '/project/source?file=' + file + '&workspace=manufacture'
      const router = testNavigation(
        createWorkspaceRoutes({
          inputs: inputs(),
        }),
        { loadProject: loader, initialEntries: [href] }
      )
      onTestFinished(() => router.dispose())
      render(
        <TestView service={services.required(routerService)} router={router}>
          <ModalContainer enterTimeout={0} exitTimeout={0} />
        </TestView>
      )
      await screen.findByRole('button', { name: 'Submit a New Job' })
      const part = {
        entry: 'plate.kcl',
        project: { id: 'source', version: 'save', root: '', pdfs: [] },
        source: 'Fixture',
        files: [],
        specs: {
          material: 'Aluminum',
          finish: 'Anodized',
          quantity: 3,
          notes: 'Keep this',
        },
      }
      const job = { jobId: 'job', jobVersionId: 'job-save' }
      const draft: FactoryDraft = revision
        ? editing
          ? { ...job, parts: [part], submittedParts: [part] }
          : { ...job, order: { ...job, expedited: false, parts: [part] } }
        : {
            opening:
              mode === 'cloud order only'
                ? undefined
                : projects.currentSession.peek(),
            order: {
              expedited: false,
              parts: [part],
              delivery: {
                contact: { recipient: 'Person', phone: '2025550100' },
                postal: {
                  street1: '100 Sample Street',
                  street2: '',
                  city: 'Example',
                  state: 'CA',
                  zip: '90001',
                  country: 'US',
                },
              },
            },
          }
      act(() => {
        ;(account.draft as { value: FactoryDraft }).value = draft
      })
      const tabId = tabs.activeId.peek()
      if (mode === 'rebind') {
        if (!tabId) throw new Error('Missing source tab')
        act(() => state.view.open(tabId))
        await screen.findByRole('button', {
          name: expectedButton,
        })
      }
      if (mode === 'rebind' || mode === 'cloud order only')
        await act(() => tabs.selectProject({ remoteProjectId: 'other' }))
      else if (mode === 'separate tab')
        await act(() =>
          router.navigate(
            '/project/other?workspace=manufacture&scope=project',
            { state: newWorkspaceTabHistory }
          )
        )
      if (mode !== 'same project')
        await waitFor(() =>
          expect(router.entry.pathname).toBe('/project/other')
        )
      if (mode === 'rebind') {
        await screen.findByRole('button', { name: 'Resume draft' })
        expect(screen.queryByRole('dialog')).toBeNull()
        expect(account.draft.peek()).toBe(draft)
      }
      if (action === 'Submit a New Job') {
        const start = await screen.findByRole('button', { name: action })
        fireEvent.click(start)
        if (mode === 'rebind') {
          const dialog = await screen.findByRole('dialog')
          if (revision) {
            fireEvent.keyDown(dialog, { key: 'Escape' })
          } else {
            fireEvent.click(
              within(dialog).getByRole('button', { name: 'Close' })
            )
          }
          await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
          expect(router.entry.pathname).toBe('/project/other')
          expect(account.draft.peek()).toBe(draft)
          fireEvent.click(start)
        }
        fireEvent.click(
          await screen.findByRole('button', { name: 'Resume Draft' })
        )
      } else {
        fireEvent.click(await screen.findByRole('button', { name: action }))
      }
      await waitFor(() => {
        const { pathname, search } = router.entry
        expect(pathname).toBe('/project/source')
        expect(new URLSearchParams(search).get('file')).toBe(file)
        expect(new URLSearchParams(search).get('workspace')).toBe('manufacture')
      })
      expect(
        await screen.findByRole('button', {
          name: expectedButton,
        })
      ).toBeVisible()
      expect(account.draft.peek()).toBe(draft)
      if (mode === 'same project' || mode === 'separate tab')
        expect(tabs.activeId.peek()).toBe(tabId)
      if (mode !== 'same project')
        expect(
          tabs.items.peek().some((t) => t.href.includes('/project/other'))
        ).toBe(true)
    }
  )
  it('retains the quote source while rebinding the Manufacture tab', async ({
    onTestFinished,
  }) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ items: [] }))
    )
    signedIn.value = true
    await services.replace(menuEntries, [manufacture, modelingArea])
    const factory = services.required(factoryService)
    const state = factory.peek()
    if (!('account' in state)) throw new Error('Missing Manufacturing account')
    const { account } = state
    vi.spyOn(account, 'catalog').mockResolvedValue({
      materials: ['Aluminum'],
      finishes: ['Anodized'],
      addresses: [],
    })
    const tabs = services.required(workspaceTabsService)
    const projects = services.required(projectSessionService)
    const bracket = createSession(
      'Bracket',
      ['main.kcl', 'other.kcl'].map((name) => ({
        name,
        path: '/projects/Bracket/' + name,
        children: null,
      }))
    ).project.peek()
    const plate = createSession('Plate', [
      { name: 'main.kcl', path: '/projects/Plate/main.kcl', children: null },
    ]).project.peek()
    const openPlate = vi.fn(() => projects.openProject(plate, { reuse: true }))
    const local = vi.fn((address: ProjectAddress, input: LoadInput) => {
      if (address.type === 'local' && address.path === plate.contents.path) {
        // A canonical URL can revalidate the route after the project opens.
        const opening = projects.currentSession.peek()
        return loadRouteEditor(
          opening?.project.peek() === plate ? opening : openPlate(),
          input
        )
      }
      return loadRouteEditor(
        projects.openProject(bracket, { reuse: true }),
        input
      )
    })
    const router = testNavigation(
      [
        ...createWorkspaceRoutes({
          inputs: inputs(),
        }),
      ],
      {
        loadProject: local,
        initialEntries: [
          '/local/%2Fprojects%2FBracket?file=main.kcl&workspace=manufacture',
        ],
      }
    )
    onTestFinished(() => router.dispose())
    render(
      <TestView service={services.required(routerService)} router={router}>
        <ModalContainer enterTimeout={0} exitTimeout={0} />
      </TestView>
    )
    await screen.findByRole('region', { name: 'Project Files' })
    act(() => {
      const id = account.addPendingPart(account.draft.peek())
      if (!id) throw new Error('Missing quote card')
      const read = new AbortController().signal
      expect(
        account.startPartRead(
          account.draft.peek(),
          id,
          'main.kcl',
          read,
          projects.currentSession.peek()
        )
      ).toBeUndefined()
      account.finishPartRead(id, read, {
        project: { root: bracket.contents.path, pdfs: [] },
        source: 'Bracket',
        entry: 'main.kcl',
        files: [{ path: 'main.kcl', data: new Blob(['// main']) }],
      })
      account.changePendingSpecs(account.draft.peek(), id, {
        fields: {
          material: 'Aluminum',
          finish: 'Anodized',
          quantity: '1',
          notes: '',
        },
        pdfs: [],
      })
      expect(
        account.commitPendingPart(account.draft.peek(), id, {
          materials: ['Aluminum'],
          finishes: ['Anodized'],
          addresses: [],
        })
      ).toBeUndefined()
    })
    const draft = account.draft.peek()
    const tabId = tabs.activeId.peek()
    if (!tabId) throw new Error('Missing project tab')
    act(() => state.view.open(tabId))
    await screen.findByRole('button', { name: 'Edit main.kcl' })
    const opening = projects.currentSession.peek()
    const dialog = { name: 'Switch projects?' }

    await act(() =>
      router.navigate(
        '/local/%2Fprojects%2FBracket?file=other.kcl&workspace=manufacture',
        { state: workspaceTabHistory(tabId) }
      )
    )
    await waitFor(() =>
      expect(new URLSearchParams(router.entry.search).get('file')).toBe(
        'other.kcl'
      )
    )
    expect(screen.getByRole('button', { name: 'Edit main.kcl' })).toBeVisible()
    expect(screen.queryByRole('dialog', dialog)).toBeNull()
    const chooseWorkspace = (workspace: string) =>
      act(async () => {
        await tabs.selection.peek()?.select(workspace)
      })
    await chooseWorkspace('modeling')
    expect(tabs.selection.peek()?.workspace.id).toBe('modeling')
    expect(screen.queryByRole('dialog', dialog)).toBeNull()
    expect(account.draft.peek()).toBe(draft)
    await chooseWorkspace('manufacture')
    expect(account.draft.peek()).toBe(draft)
    await act(() => tabs.selectProject({ localProjectPath: '/projects/Plate' }))
    // The router can publish the URL before the tab switches to Plate.
    await waitFor(() => {
      expect(router.entry.pathname).toBe('/local/%2Fprojects%2FPlate')
      const tab = tabs.items.peek().find(({ id }) => id === tabId)
      expect(tab?.href).toContain(router.entry.pathname)
    })
    expect(openPlate).toHaveBeenCalledTimes(1)
    expect(tabs.activeId.peek()).toBe(tabId)
    expect(factory.peek()).toBe(state)
    expect(account.draft.peek()).toBe(draft)
    expect(projects.currentSession.peek()).not.toBe(opening)
    expect(opening?.signal.aborted).toBe(false)
    fireEvent.click(await screen.findByRole('button', { name: 'Resume draft' }))
    await screen.findByRole('button', { name: 'Edit main.kcl' })
    expect(router.entry.pathname).toBe('/local/%2Fprojects%2FBracket')
    expect(projects.currentSession.peek()).toBe(opening)
    expect(account.draft.peek()).toBe(draft)
    await act(() => tabs.selectProject({ localProjectPath: '/projects/Plate' }))
    await waitFor(() =>
      expect(projects.currentSession.peek()).not.toBe(opening)
    )
    // Returning to Plate selects its retained tab. Bracket is still open.
    const sourceTab = tabs.items
      .peek()
      .find((tab) => tab.scope !== 'global' && tab.opening === opening)
    if (!sourceTab) throw new Error('Expected the resumed Bracket tab')
    await act(() => tabs.closeTab(sourceTab.id))
    expect(opening?.signal.aborted).toBe(false)
    act(() => {
      account.discard(draft)
    })
    expect(opening?.signal.aborted).toBe(true)
  })
  it('keeps an unfinished rename when deleting a different Workspace', () => {
    const field = workspaceSettings.layout.workspaces.createSetting()
    services.required(settingsService).current.value.layout.workspaces = field
    field.user = ['Inspection', 'Packing'].map((label) => ({
      ...libraryView,
      id: 'user.global.' + label,
      label,
    }))
    const { rerender } = render(<PersonalWorkspaces />)
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0])
    fireEvent.change(screen.getByLabelText('Edit Workspace'), {
      target: { value: 'Inspection desk' },
    })
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete' })[1])
    fireEvent.click(screen.getByRole('button', { name: 'Confirm delete' }))
    rerender(<PersonalWorkspaces />)
    expect(screen.queryByText('Packing')).toBeNull()
    expect(screen.getByLabelText('Edit Workspace')).toHaveValue(
      'Inspection desk'
    )
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(field.user?.map((item) => item.label)).toEqual(['Inspection desk'])
  })
  it('returns to a custom Workspace through browser history', async ({
    onTestFinished,
  }) => {
    services.required(settingsService).current.value.layout.workspaces =
      workspaceSettings.layout.workspaces.createSetting()
    const key = 'zds.workspaceLibrary'
    const previous = window.localStorage.getItem(key)
    window.localStorage.removeItem(key)
    onTestFinished(() => {
      if (previous === null) window.localStorage.removeItem(key)
      else window.localStorage.setItem(key, previous)
    })
    await services.replace(menuEntries, [workspaces])
    const router = testNavigation(
      [
        {
          scope: globalScope,
          element: <Home />,
          dialogs: { settings: <PersonalWorkspaces /> },
        },
      ],
      { initialEntries: ['/home'] }
    )
    render(
      <TestView service={services.required(routerService)} router={router} />
    )
    fireEvent.click(
      await screen.findByRole('button', { name: 'Workspace options' })
    )
    fireEvent.click(
      await screen.findByRole('menuitem', { name: 'Manage Workspaces' })
    )
    const name = await screen.findByPlaceholderText('Workspace name')
    expect(router.entry.pathname).toBe('/home')
    expect(router.entry.search).toContain('settings=user')
    expect(router.entry.hash).toBe('#workspaces')
    fireEvent.change(name, {
      target: { value: 'Reading' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Create Workspace' }))
    expect(
      await screen.findByRole('link', { name: 'Reading' })
    ).toHaveAttribute('aria-current', 'page')
    expect(router.entry.search).toMatch(/^\?workspace=user\.global\./)
    await act(() => router.navigate(-1))
    expect(screen.getByRole('combobox', { name: 'Workspace' })).toHaveValue(
      'Home'
    )
    await act(() => router.navigate(1))
    expect(screen.getByRole('combobox', { name: 'Workspace' })).toHaveValue(
      'Reading'
    )
    router.dispose()
  })
  it('restores Design tools from Reset layout before opening a project', async ({
    onTestFinished,
  }) => {
    const key = 'zds.workspace.design'
    const previous = window.localStorage.getItem(key)
    onTestFinished(() => {
      if (previous === null) window.localStorage.removeItem(key)
      else window.localStorage.setItem(key, previous)
    })
    await installGlobalWorkspaces()
    const router = testNavigation([{ scope: globalScope, element: <Home /> }], {
      initialEntries: ['/home?workspace=design'],
    })
    render(
      <TestView service={services.required(routerService)} router={router} />
    )
    const options = await screen.findByRole('button', {
      name: 'Workspace options',
    })
    const active = services
      .required(workspaceTabsService)
      .selection.peek()?.arrangement
    if (!active) throw new Error('Missing Design layout')
    act(() => active.set(area('welcome', 'global', 'home.welcome')))
    expect(screen.queryByRole('region', { name: 'Feature Tree' })).toBeNull()
    fireEvent.click(options)
    fireEvent.click(
      await screen.findByRole('menuitem', { name: 'Reset layout' })
    )
    for (const name of [
      'Project Files',
      'Feature Tree',
      '3D Viewer',
      'Zookeeper',
    ]) {
      expect(screen.getByRole('region', { name })).toBeVisible()
    }
    expect(screen.queryByRole('region', { name: 'Welcome' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Libraries' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Expand Analysis' })).toBeNull()
    expect(
      screen.queryByRole('button', { name: 'Expand Manufacture' })
    ).toBeNull()
    expect(screen.queryByText(/is unavailable/)).toBeNull()
    router.dispose()
  })
  it('distinguishes same-named cloud tabs and their close buttons', async () => {
    await installGlobalWorkspaces()
    const projects = services.required(projectSessionService)
    const tabs = services.required(workspaceTabsService)
    for (const [id, title] of [
      ['one-12345678', 'Bracket'],
      ['two-34567890', 'Bracket'],
      ['three-12341234', 'Étau'],
      ['four-56785678', 'E\u0301tau'],
    ]) {
      const project = createSession(id).project.value
      project.metadata.title = title
      project.storage = { type: 'cloud', projectId: id }
      tabs.visitProject(
        { scope: 'project', project: { kind: 'cloud', id } },
        projects.openProject(project),
        projects.retain
      )
    }
    const router = testNavigation([{ scope: globalScope, element: <Home /> }], {
      initialEntries: ['/home'],
    })
    render(
      <TestView service={services.required(routerService)} router={router} />
    )
    const strip = within(
      await screen.findByRole('navigation', { name: 'Workspace tabs' })
    )
    for (const name of [
      '12345678 · Bracket',
      '34567890 · Bracket',
      '12341234 · Étau',
      '56785678 · E\u0301tau',
    ]) {
      expect(strip.getByRole('link', { name })).toHaveAttribute('title', name)
      expect(
        strip.getByRole('button', { name: 'Close ' + name + ' tab' })
      ).toBeVisible()
    }
    fireEvent.click(
      strip.getByRole('button', { name: 'Close 12345678 · Bracket tab' })
    )
    expect(await strip.findByRole('link', { name: 'Bracket' })).toHaveAttribute(
      'href',
      expect.stringContaining('/project/two-34567890')
    )
    router.dispose()
  })

  it.for(['main.kcl', 'part.kcl'])(
    'restores chat-only Home and keeps Forward after opening %s in Design',
    async (name, { onTestFinished }) => {
      await services.replace(menuEntries, [workspaces, modelingArea])
      const session = openProject('Bracket', [
        {
          name: 'main.kcl',
          path: '/projects/Bracket/main.kcl',
          children: null,
        },
        {
          name: 'part.kcl',
          path: '/projects/Bracket/part.kcl',
          children: null,
        },
      ])
      const router = createFileRouter(session, {
        pathname: '/local/%2Fprojects%2FBracket',
        search: '?file=main.kcl&workspace=home.preview',
        state: { newHomeProject: true },
      })
      onTestFinished(() => router.dispose())
      render(
        <TestView service={services.required(routerService)} router={router} />
      )
      const { selection } = services.required(workspaceTabsService)
      const picker = await screen.findByRole('button', {
        name: 'Show workspaces',
      })
      const home = selection.peek()!
      expect(screen.queryByRole('region', { name: 'Modeling' })).toBeNull()
      fireEvent.click(picker)
      fireEvent.click(await screen.findByRole('option', { name: 'Design' }))
      await waitFor(() =>
        expect(selection.peek()?.workspace.id).toBe('modeling')
      )
      const design = selection.peek()!
      await waitFor(() => expect(design.arrangement.canUndo()).toBe(true))
      await act(async () => design.openFile?.('/projects/Bracket/' + name))
      await act(async () => design.arrangement.undo())
      expect(selection.peek()?.arrangement).toBe(home.arrangement)
      expect(screen.queryByRole('region', { name: 'Modeling' })).toBeNull()
      expect(router.entry.search).toContain('file=' + name)
      await waitFor(() => expect(home.arrangement.canRedo()).toBe(true))
      await act(async () => home.arrangement.redo())
      expect(selection.peek()?.arrangement).toBe(design.arrangement)
      expect(router.entry.search).toContain('file=' + name)
    }
  )

  it('switches a single global tab between Home and Interface and restores Home on Back', async () => {
    await installGlobalWorkspaces()
    await services.replace(menuEntries, [
      workspaces,
      designAreas,
      viewer,
      ...[
        ['kcl.feature-tree', 'Feature Tree'],
        ['kcl.named-views', 'Named Views'],
      ].map(([id, label]) =>
        contribute(workspaceAreasFacet, () => ({
          id,
          label,
          scope: 'file' as const,
          matches: () => false,
          bind: () => () => null,
          Unbound: () => <p>Choose a model</p>,
        }))
      ),
    ])
    const router = testNavigation([{ scope: globalScope, element: <Home /> }], {
      initialEntries: ['/home?sort_by=name'],
    })
    render(
      <TestView service={services.required(routerService)} router={router} />
    )
    expect(
      await screen.findByRole('textbox', { name: 'Ask Zookeeper' })
    ).toBeVisible()
    expect(screen.queryByRole('region', { name: 'Welcome' })).toBeNull()
    expect(screen.queryByText('Project browser')).toBeNull()
    const bar = screen.getByRole('region', { name: 'Workspace status' })
    expect(screen.getByTestId('app-header').nextElementSibling).toBe(bar)
    expect(within(bar).getByText('Global')).toBeVisible()
    expect(screen.queryByRole('contentinfo')).toBeNull()
    const strip = within(
      await screen.findByRole('navigation', { name: 'Workspace tabs' })
    )
    const picker = strip.getByRole('combobox', { name: 'Workspace' })
    expect(picker).toHaveValue('Home')
    expect(strip.queryByText('Home')).toBeNull()
    fireEvent.click(strip.getByRole('button', { name: 'Show workspaces' }))
    expect(picker).toHaveFocus()
    fireEvent.click(await screen.findByRole('option', { name: 'Interface' }))
    expect(
      await screen.findByRole('link', { name: 'Interface' })
    ).toHaveAttribute('aria-current', 'page')
    await waitFor(() => expect(picker).not.toHaveFocus())
    expect(screen.queryByRole('link', { name: 'Home' })).toBeNull()
    expect(router.entry.search).toBe('?sort_by=name&workspace=api')
    expect(
      within(
        screen.getByRole('region', { name: 'Workspace status' })
      ).getByText('Global')
    ).toBeVisible()
    expect(
      await screen.findByRole('region', { name: 'API tokens' })
    ).toBeVisible()
    expect(screen.queryByText('Project browser')).toBeNull()
    expect(screen.queryByRole('textbox', { name: 'Ask Zookeeper' })).toBeNull()
    await act(() => router.navigate(-1))
    expect(screen.getByRole('combobox', { name: 'Workspace' })).toHaveAttribute(
      'placeholder',
      'Home'
    )
    expect(
      await screen.findByRole('textbox', { name: 'Ask Zookeeper' })
    ).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Show workspaces' }))
    expect(
      (await screen.findAllByRole('option')).map((item) => item.textContent)
    ).toEqual(['Home', 'Libraries', 'Interface', 'Account'])
    fireEvent.click(screen.getByRole('option', { name: 'Libraries' }))
    expect(await screen.findByRole('region', { name: 'Welcome' })).toBeVisible()
    expect(await screen.findByText('Project browser')).toBeVisible()
    expect(router.entry.search).toBe('?sort_by=name&workspace=home.library')
    router.dispose()
  })
  it('opens the Libraries workspace from Design and returns to Home on Back', async () => {
    await installGlobalWorkspaces()
    const user = userEvent.setup()
    const router = testNavigation([{ scope: globalScope, element: <Home /> }], {
      initialEntries: ['/home'],
    })
    render(
      <TestView service={services.required(routerService)} router={router} />
    )
    await user.click(
      await screen.findByRole('button', { name: 'Filter libraries' })
    )
    await user.click(
      await screen.findByRole('button', { name: 'Manage Libraries...' })
    )
    const libraries = await screen.findByRole('region', { name: 'Libraries' })
    expect(await within(libraries).findByText('Project browser')).toBeVisible()
    expect(screen.getByRole('region', { name: 'Welcome' })).toBeVisible()
    expect(router.entry.search).toBe('?workspace=home.library')
    await act(() => router.navigate(-1))
    expect(
      await screen.findByRole('button', { name: 'Filter libraries' })
    ).toBeVisible()
    expect(screen.queryByRole('region', { name: 'Libraries' })).toBeNull()
    router.dispose()
  })
  it('opens old library links in the Libraries workspace', async () => {
    await installGlobalWorkspaces()
    const router = testNavigation([{ scope: globalScope, element: <Home /> }], {
      initialEntries: ['/library/personal?workspace=home'],
    })
    render(
      <TestView service={services.required(routerService)} router={router} />
    )
    const libraries = await screen.findByRole('region', { name: 'Libraries' })
    expect(await within(libraries).findByText('Project browser')).toBeVisible()
    expect(screen.getByRole('region', { name: 'Welcome' })).toBeVisible()
    router.dispose()
  })
  it('slides when opening, switching and closing the active tab in strip order', async ({
    onTestFinished,
  }) => {
    await installGlobalWorkspaces()
    const home = '/home?workspace=home.dashboard'
    const router = testNavigation([{ scope: globalScope, element: <Home /> }], {
      initialEntries: [home],
    })
    const directions: string[] = []
    let reduce = false
    const skipTransition = vi.fn()
    const original = Object.getOwnPropertyDescriptor(
      document,
      'startViewTransition'
    )
    onTestFinished(() => {
      router.dispose()
      vi.unstubAllGlobals()
      if (original)
        Object.defineProperty(document, 'startViewTransition', original)
      else Reflect.deleteProperty(document, 'startViewTransition')
    })
    vi.stubGlobal('CSS', { ...globalThis.CSS, supports: () => true })
    vi.stubGlobal('matchMedia', () => ({
      matches: reduce,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
    Object.defineProperty(document, 'startViewTransition', {
      configurable: true,
      value: ({
        types,
        update,
      }: {
        types: string[]
        update: () => Promise<void>
      }) => {
        directions.push(...types)
        const updateCallbackDone = Promise.resolve().then(update)
        return {
          updateCallbackDone,
          ready: updateCallbackDone,
          finished: updateCallbackDone,
          skipTransition,
        }
      },
    })
    render(
      <TestView service={services.required(routerService)} router={router} />
    )
    const user = userEvent.setup()
    await screen.findByRole('navigation', { name: 'Workspace tabs' })
    const strip = () =>
      within(screen.getByRole('navigation', { name: 'Workspace tabs' }))
    const homes = () => strip().queryAllByRole('link', { name: 'Home' })
    const add = async () => {
      const count = homes().length
      await user.click(strip().getByRole('button', { name: 'New Home tab' }))
      await waitFor(() =>
        expect(homes()[count]).toHaveAttribute('aria-current', 'page')
      )
    }
    const select = async (index: number) => {
      await user.click(homes()[index])
      await waitFor(() =>
        expect(homes()[index]).toHaveAttribute('aria-current', 'page')
      )
    }
    const close = async (index: number) => {
      const count = homes().length
      await user.click(
        strip().getAllByRole('button', { name: 'Close Home tab' })[index]
      )
      await waitFor(() => expect(homes()).toHaveLength(count - 1))
    }

    await add()
    expect(homes().map((tab) => tab.getAttribute('href'))).toEqual(['/', '/'])
    await select(0)
    const previousEntry = router.entry.key
    await select(1)
    const selectedEntry = router.entry.key
    await select(1)
    expect(router.entry.key).toBe(selectedEntry)
    await act(() => router.navigate(-1))
    await waitFor(() =>
      expect(homes()[0]).toHaveAttribute('aria-current', 'page')
    )
    expect(router.entry.key).toBe(previousEntry)
    await act(() => router.navigate(1))
    await waitFor(() =>
      expect(homes()[1]).toHaveAttribute('aria-current', 'page')
    )
    expect(directions).toEqual(['tab-next', 'tab-previous', 'tab-next'])

    reduce = true
    await select(0)
    await add()
    await close(2)
    expect(directions).toHaveLength(3)
    reduce = false

    await close(1)
    expect(directions.at(-1)).toBe('tab-previous')
    await add()
    await select(0)
    await close(0)
    expect(homes()[0]).toHaveAttribute('aria-current', 'page')
    expect(directions.at(-1)).toBe('tab-next')

    await add()
    const beforeInactiveClose = directions.length
    await close(0)
    expect(directions).toHaveLength(beforeInactiveClose)
    await close(0)
    expect(await screen.findByRole('link', { name: 'Open Home' })).toBeVisible()
    expect(directions.at(-1)).toBe('tab-previous')
    await add()
    expect(directions.at(-1)).toBe('tab-next')
    expect(skipTransition).not.toHaveBeenCalled()
  })

  it('switches between Home tabs, closes the last tab and starts again from an empty strip', async () => {
    vi.spyOn(desktop, 'isDesktop').mockReturnValue(true)
    await services.replace(tabRegistration, [])
    await installGlobalWorkspaces()
    const router = testNavigation([{ scope: globalScope, element: <Home /> }], {
      initialEntries: ['/home'],
    })
    render(
      <TestView service={services.required(routerService)} router={router} />
    )
    const strip = within(
      await screen.findByRole('navigation', { name: 'Workspace tabs' })
    )
    const homes = () => strip.queryAllByRole('link', { name: 'Home' })
    const click = async (name: string) => {
      await act(async () => {
        fireEvent.click(strip.getByRole('button', { name }))
      })
    }
    async function shortcut(chord: string) {
      const match = matchKeymapKeystrokes(
        services.get(keymapFacet),
        [],
        [chord]
      )
      if (match.type !== 'full') throw new Error('Missing shortcut ' + chord)
      const command = services
        .get(commandsFacet)
        .find((item) => item.id === match.item.command)
      if (!command) throw new Error('Missing command for ' + chord)
      await act(async () => {
        await runCommand(command, {})
      })
    }
    const home = librarySearch(services)
    home.setQuery('bracket')
    await shortcut('mod+t')
    expect(home.query).toBe('')
    home.setQuery('gear')
    expect(homes()).toHaveLength(2)
    expect(homes()[1]).toHaveAttribute('aria-current', 'page')
    await act(() => router.navigate(-1))
    expect(home.query).toBe('bracket')
    expect(homes()[0]).toHaveAttribute('aria-current', 'page')
    await act(() => router.navigate(1))
    expect(home.query).toBe('gear')
    expect(homes()[1]).toHaveAttribute('aria-current', 'page')
    await act(async () => {
      fireEvent.click(
        strip.getAllByRole('button', { name: 'Close Home tab' })[1]
      )
    })
    expect(homes()).toHaveLength(1)
    expect(homes()[0]).toHaveAttribute('aria-current', 'page')
    await shortcut('mod+w')
    expect(homes()).toHaveLength(0)
    expect(screen.queryByRole('textbox', { name: 'Ask Zookeeper' })).toBeNull()
    await click('New Home tab')
    expect(
      await screen.findByRole('textbox', { name: 'Ask Zookeeper' })
    ).toBeVisible()
    await click('New Home tab')
    expect(
      strip.queryByRole('button', { name: 'Close all tabs' })
    ).not.toBeInTheDocument()
    await shortcut('mod+shift+w')
    expect(homes()).toHaveLength(0)
    expect(screen.getByRole('link', { name: 'Open Home' })).toBeVisible()
    router.dispose()
  })
  const modelingArea = factory({
    dependencies: { sources: observe(sceneSourcesFacet) },
    create: ({ sources }) => ({
      items: [
        contribute(workspaceAreasFacet, () =>
          withScenePreview(
            {
              id: 'kcl.modeling',
              label: 'Modeling',
              scope: 'file',
              matches: '.kcl',
              Unbound: () => <p>Choose a model</p>,
              bind: () => () => <p>Modeling scene</p>,
            },
            sources
          )
        ),
      ],
    }),
  })
  it('selects Design from the available Modeling Area when a scene source changes', async () => {
    const sources = slot([])
    const preview = contribute(sceneSourcesFacet, () => ({
      id: 'fixture',
      matches: ({ src }) => src.endsWith('.fixture'),
      open: ({ onDispose }) => {
        const view = modelingTestContext()
        onDispose(view.dispose)
        return view.context
      },
    }))
    await services.replace(menuEntries, [modelingArea, viewer, sources])
    const path = '/projects/Bracket/part.fixture'
    const session = openProject('Bracket', [
      { name: 'part.fixture', path, children: null },
    ])
    const editors = services.required(editorsService)
    const editor = requireSuccess(editors.openEditor(path, 'part'))
    requireSuccess(editors.createAreaGroup(editor))
    await renderFilesPane(
      session,
      undefined,
      '/local/%2Fprojects%2FBracket?file=part.fixture&workspace=design'
    )
    const tabs = services.required(workspaceTabsService)
    const layout = () => tabs.selection.peek()?.workspace.id
    expect(layout()).toBe('code')
    const tab = tabs.activeId.peek()
    await act(async () => services.replace(sources, [preview]))
    expect(layout()).toBe('modeling')
    expect(
      await screen.findByRole('region', { name: 'Modeling' })
    ).toBeVisible()
    await act(async () => services.replace(sources, []))
    expect(layout()).toBe('code')
    expect(tabs.activeId.peek()).toBe(tab)
  })

  it('previews STEP files in the Design modeling pane and restores Modeling for KCL', async () => {
    await services.replace(menuEntries, [
      modelingArea,
      viewer,
      step,
      manufacture,
    ])
    const session = openProject(
      'Bracket',
      ['main.kcl', 'plate.step', 'pin.STP'].map((name) => ({
        name,
        path: '/projects/Bracket/' + name,
        children: null,
      }))
    )
    await renderFilesPane(
      session,
      undefined,
      '/local/%2Fprojects%2FBracket?workspace=project'
    )
    const user = userEvent.setup()
    const open = async (name: string) =>
      user.click(await screen.findByRole('treeitem', { name }))
    const click = async (name: string) =>
      user.click(await screen.findByRole('button', { name }))
    await open('main.kcl')
    expect(await screen.findByText('Modeling scene')).toBeVisible()
    const tabs = services.required(workspaceTabsService)
    const id = tabs.activeId.peek()
    const tabCount = tabs.items.peek().length
    await click('Expand Recent Chats')
    const chats = await screen.findByText('Saved conversations')
    const layout = tabs.selection.peek()?.arrangement.get()
    const saved = localStorage.getItem('zds.workspace.modeling')
    expect(saved).not.toBeNull()

    for (const name of ['plate.step', 'pin.STP']) {
      await open(name)
      const scene = await screen.findByRole('region', { name: 'Modeling' })
      expect(await within(scene).findByText(name)).toBeVisible()
      expect(within(scene).getByTestId('stream')).toBeVisible()
      expect(scene).toHaveAttribute('data-area-instance', 'modeling-scene')
      expect(tabs.activeId.peek()).toBe(id)
      expect(tabs.items.peek()).toHaveLength(tabCount)
      const selected = tabs.selection.peek()
      expect(selected?.workspace.id).toBe('modeling')
      expect(selected?.options.map((option) => option.label)).not.toContain(
        '3D Viewer'
      )
      expect(selected?.arrangement.get()).toBe(layout)
      expect(localStorage.getItem('zds.workspace.modeling')).toBe(saved)
      expect(chats).toBeVisible()
    }
    await open('main.kcl')
    expect(await screen.findByText('Modeling scene')).toBeVisible()
    expect(screen.queryByRole('region', { name: '3D Viewer' })).toBeNull()
    expect(tabs.activeId.peek()).toBe(id)
    expect(tabs.selection.peek()?.arrangement.get()).toBe(layout)

    await open('pin.STP')
    const modelingPane = screen.getByRole('region', { name: 'Modeling' })
    await user.pointer({
      target: within(modelingPane).getByRole('combobox', { name: 'Area type' }),
      keys: '[MouseRight]',
    })
    await user.click(
      await screen.findByRole('menuitem', { name: 'Move or swap…' })
    )
    expect(screen.getByText('Moving Modeling')).toBeVisible()
    await click('Cancel move')

    const arrangement = tabs.selection.peek()?.arrangement
    await act(async () => arrangement?.begin())
    const surface = modelingPane.closest('[data-layout-surface]')
    const corner = modelingPane.querySelector<HTMLElement>(
      '[data-resize="bottom-right"]'
    )
    if (!surface || !corner) throw new Error('Missing resize surface')
    vi.spyOn(surface, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 1200, 800)
    )
    corner.setPointerCapture = vi.fn()
    corner.hasPointerCapture = () => false
    const pointer = { pointerId: 1, button: 0, isPrimary: true }
    fireEvent.pointerDown(corner, { ...pointer, clientX: 800, clientY: 600 })
    fireEvent.pointerMove(corner, { ...pointer, clientX: 700, clientY: 500 })
    expect(screen.getByText('· Resize').parentElement).toHaveTextContent(
      'Modeling'
    )
    fireEvent.keyDown(window, { key: 'Escape' })
    await act(async () => arrangement?.cancel())
    expect(localStorage.getItem('zds.workspace.modeling')).toBe(saved)

    await click('Collapse Modeling')
    await click('Expand Modeling')
    const scene = within(
      await screen.findByRole('region', { name: 'Modeling' })
    )
    await user.click(scene.getByRole('button', { name: 'Lock to this file' }))
    await open('main.kcl')
    expect(scene.getByText('pin.STP')).toBeVisible()
    await user.click(
      scene.getByRole('button', { name: 'Unlock and follow selected file' })
    )
    expect(await screen.findByText('Modeling scene')).toBeVisible()

    await act(async () => {
      await tabs.selection.peek()?.select('manufacture')
    })
    await open('plate.step')
    const preview = await screen.findByRole('region', { name: '3D Viewer' })
    expect(await within(preview).findByTestId('stream')).toBeVisible()
    expect(tabs.selection.peek()?.workspace.id).toBe('manufacture')
  })

  it.for(['notes.txt', 'other.kcl'])(
    'opens the locked Home model in Design while %s is selected',
    async (selected, { onTestFinished }) => {
      await services.replace(menuEntries, [workspaces, modelingArea])
      const files = ['Café + pin.kcl', selected].map((name) => ({
        name,
        path: '/projects/Bracket/' + name,
        children: null,
      }))
      const session = openProject('Bracket', files)
      const editors = services.required(editorsService)
      for (const file of files) {
        const editor = requireSuccess(
          editors.openEditor(file.path, 'width = 4')
        )
        requireSuccess(editors.createAreaGroup(editor))
      }
      const router = testNavigation(
        [
          {
            scope: projectScope,
            element: <ProjectShell inputs={inputs()} session={session} />,
          },
        ],
        {
          initialEntries: [
            '/local/%2Fprojects%2FBracket?file=' +
              encodeURIComponent(files[0].name) +
              '&workspace=home.preview',
          ],
        }
      )
      onTestFinished(() => router.dispose())
      render(
        <TestView service={services.required(routerService)} router={router} />
      )
      const { selection } = services.required(workspaceTabsService)
      const scene = within(
        await screen.findByRole('region', { name: 'Modeling' })
      )
      fireEvent.click(scene.getByRole('button', { name: 'Lock to this file' }))
      const preview = selection.peek()!
      await act(async () => preview.openFile?.(files[1].path))
      const file = () => new URLSearchParams(router.entry.search).get('file')
      expect(file()).toBe(selected)
      expect(scene.getByText('Modeling scene')).toBeVisible()
      fireEvent.click(
        screen.getByRole('button', { name: 'Open in Design Workspace' })
      )
      await waitFor(() =>
        expect(selection.peek()?.workspace.id).toBe('modeling')
      )
      expect(selection.peek()?.tabId).toBe(preview.tabId)
      expect(file()).toBe(files[0].name)
      await act(async () => router.navigate(-1))
      expect(selection.peek()?.arrangement).toBe(preview.arrangement)
      expect(file()).toBe(selected)
    }
  )

  it('opens Design from a new Home project before Modeling appears', async () => {
    await services.replace(menuEntries, [workspaces, modelingArea])
    const session = openProject('Bracket', [])
    render(
      <TestNavigation
        service={services.required(routerService)}
        initialEntries={[
          {
            pathname: '/local/%2Fprojects%2FBracket',
            search: '?workspace=home.preview&scope=project',
            state: { newHomeProject: true },
          },
        ]}
      >
        <ProjectShell inputs={inputs()} session={session} />
      </TestNavigation>
    )
    const { selection } = services.required(workspaceTabsService)
    const button = await screen.findByRole('button', {
      name: 'Open in Design Workspace',
    })
    expect(
      screen.getByRole('region', { name: 'Workspace status' })
    ).toContainElement(button)
    expect(screen.queryByRole('region', { name: 'Modeling' })).toBeNull()
    const preview = selection.peek()!
    expect(preview.workspace.id).toBe('home.preview')
    fireEvent.click(button)
    await waitFor(() => expect(selection.peek()?.workspace.id).toBe('project'))
    expect(selection.peek()?.tabId).toBe(preview.tabId)
    expect(
      screen.queryByRole('button', { name: 'Open in Design Workspace' })
    ).toBeNull()
  })

  it('records Open in Design Workspace and follows the current file when returning to the preview', async ({
    onTestFinished,
  }) => {
    await services.replace(menuEntries, [
      workspaces,
      manufacture,
      contribute(workspaceAreasFacet, () => ({
        id: 'kcl.modeling',
        label: 'Modeling',
        scope: 'file' as const,
        matches: '.kcl' as const,
        bind: () => () => <div>Modeling scene</div>,
      })),
    ])
    const files = ['main.kcl', 'part.kcl'].map((name) => ({
      name,
      path: '/projects/Bracket/' + name,
      children: null,
    }))
    const session = openProject('Bracket', files)
    const editors = services.required(editorsService)
    for (const file of files) {
      const editor = requireSuccess(editors.openEditor(file.path, 'width = 4'))
      requireSuccess(editors.createAreaGroup(editor))
    }
    const router = testNavigation(
      [
        {
          scope: projectScope,
          element: <ProjectShell inputs={inputs()} session={session} />,
        },
      ],
      {
        initialEntries: [
          '/local/%2Fprojects%2FBracket?file=main.kcl&workspace=home.preview',
        ],
      }
    )
    onTestFinished(() => router.dispose())
    render(
      <TestView service={services.required(routerService)} router={router} />
    )
    const { selection } = services.required(workspaceTabsService)
    const button = await screen.findByRole('button', {
      name: 'Open in Design Workspace',
    })
    const preview = selection.peek()!
    fireEvent.click(screen.getByRole('button', { name: 'Show workspaces' }))
    expect(await screen.findByRole('option', { name: 'Design' })).toBeVisible()
    expect(screen.getByRole('option', { name: 'Manufacture' })).toBeVisible()
    expect(screen.queryByRole('option', { name: 'Account' })).toBeNull()
    fireEvent.click(button)
    await waitFor(() => expect(selection.peek()?.workspace.id).toBe('modeling'))
    const design = selection.peek()!
    expect(design.tabId).toBe(preview.tabId)
    await waitFor(() => expect(design.arrangement.canUndo()).toBe(true))
    await act(async () => design.openFile?.(files[1].path))
    await act(async () => design.arrangement.undo())
    expect(selection.peek()?.arrangement).toBe(preview.arrangement)
    expect(router.entry.search).toContain('file=part.kcl')
    await waitFor(() => expect(preview.arrangement.canRedo()).toBe(true))
    await act(async () => preview.arrangement.redo())
    expect(selection.peek()?.arrangement).toBe(design.arrangement)
    expect(router.entry.search).toContain('file=part.kcl')
  })

  it('switches between Design and Interface in the same KCL tab and keeps Project Files in Design', async () => {
    await services.replace(menuEntries, [workspaces, manufacture])
    const session = openProject('Bracket', [
      { name: 'main.kcl', path: '/projects/Bracket/main.kcl', children: null },
    ])
    const editors = services.required(editorsService)
    const editor = requireSuccess(
      editors.openEditor('/projects/Bracket/main.kcl', 'width = 4')
    )
    const router = testNavigation(
      [
        {
          scope: projectScope,
          element: (
            <>
              <ProjectShell inputs={inputs()} session={session} />
            </>
          ),
        },
      ],
      { initialEntries: ['/local/%2Fprojects%2FBracket?file=main.kcl'] }
    )
    render(
      <TestView service={services.required(routerService)} router={router} />
    )
    const header = within(await screen.findByTestId('app-header-end'))
    const strip = within(
      await screen.findByRole('navigation', { name: 'Workspace tabs' })
    )
    expect(await strip.findByDisplayValue('Design')).toBeVisible()
    expect(strip.getByRole('link', { name: 'Bracket' })).toHaveAttribute(
      'aria-current',
      'page'
    )
    expect(header.queryByRole('combobox', { name: 'Workspace' })).toBeNull()
    await screen.findByRole('region', { name: 'Project Files' })
    expect(screen.queryByRole('region', { name: 'Libraries' })).toBeNull()
    const toolbar = within(
      screen.getByRole('region', { name: 'Workspace status' })
    )
    expect(
      toolbar.getByRole('button', { name: 'Workspace options' })
    ).toBeVisible()
    fireEvent.click(toolbar.getByRole('button', { name: 'Arrange' }))
    const arranging = within(
      toolbar.getByRole('toolbar', { name: 'Arrange layout' })
    )
    expect(
      toolbar.queryByRole('button', { name: 'Workspace options' })
    ).toBeNull()
    fireEvent.click(arranging.getByRole('button', { name: 'Done' }))
    expect(toolbar.getByRole('button', { name: 'Arrange' })).toBeVisible()
    expect(screen.getByRole('region', { name: 'Project Files' })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Expand Libraries' }))
    const libraries = await screen.findByRole('region', { name: 'Libraries' })
    expect(await within(libraries).findByText('Project browser')).toBeVisible()
    fireEvent.click(
      within(libraries).getByRole('button', { name: 'Collapse Libraries' })
    )
    for (const name of [
      'Add file to project',
      'Export 3D model',
      'Export KCL project',
    ]) {
      expect(header.queryByRole('button', { name })).not.toBeInTheDocument()
    }
    const tabs = services.required(workspaceTabsService)
    const tabId = tabs.activeId.peek()
    act(() => {
      editor.dispatch({ changes: { from: 8, to: 9, insert: '6' } })
    })
    fireEvent.click(screen.getByRole('button', { name: 'Show workspaces' }))
    const option = await screen.findByRole('option', { name: 'Interface' })
    expect(screen.getByRole('option', { name: 'Manufacture' })).toBeVisible()
    expect(screen.queryByRole('option', { name: 'Code' })).toBeNull()
    fireEvent.click(option)
    expect(await screen.findByPlaceholderText('Interface')).toBeVisible()
    expect(
      await screen.findByRole('region', { name: 'API reference' })
    ).toBeVisible()
    expect(router.entry.search).toContain('file=main.kcl')
    expect(tabs.activeId.peek()).toBe(tabId)
    const back = toolbar.getByRole('button', { name: 'Back' })
    await waitFor(() => expect(back).toBeEnabled())
    fireEvent.click(back)
    expect(await screen.findByPlaceholderText('Design')).toBeVisible()
    expect(editor.contents.peek()).toBe('width = 6')
    const forward = toolbar.getByRole('button', { name: 'Forward' })
    await waitFor(() => expect(forward).toBeEnabled())
    fireEvent.click(forward)
    expect(await screen.findByPlaceholderText('Interface')).toBeVisible()
    expect(tabs.activeId.peek()).toBe(tabId)
    expect(editor.contents.peek()).toBe('width = 6')
    fireEvent.click(screen.getByRole('button', { name: 'Show workspaces' }))
    fireEvent.click(await screen.findByRole('option', { name: 'Design' }))
    expect(await screen.findByPlaceholderText('Design')).toBeVisible()
    expect(screen.getByRole('region', { name: 'Project Files' })).toBeVisible()
    expect(tabs.activeId.peek()).toBe(tabId)
    expect(editors.editors.peek()).toContain(editor)
    expect(editor.contents.peek()).toBe('width = 6')
    router.dispose()
  })
  it.each([
    'rebind',
    'replace save provider',
    'finish normally',
    'open project',
    'switch project',
    'switch after rebind',
    'switch with new edits',
  ])(
    'checks the tab target after an asynchronous save (%s)',
    async (change) => {
      const pending = Promise.withResolvers<undefined>()
      const state = signal({ dirty: true, saving: false })
      const save = vi.fn(() => pending.promise)
      const provider = {
        state: () => state,
        save,
        withSourceLock: vi.fn(),
        lastFocusedEditor: signal(undefined),
        adopt: () => undefined,
      }
      const saving = slot([provide(editorSaveService, provider)])
      await services.replace(menuEntries, [saving])
      const navigate = vi.fn<Navigate>((_, options) => options?.onCommit?.())
      services.required(routerService).connect(navigate)
      const opening = openProject('Bracket')
      const editors = services.required(editorsService)
      const editor = requireSuccess(
        editors.openEditor('/projects/Bracket/main.kcl', 'part')
      )
      const tabs = services.required(workspaceTabsService)
      const projects = services.required(projectSessionService)
      function visit(path: string, id?: string) {
        tabs.visitProject(
          {
            scope: 'project',
            project: { kind: 'local', path: '/projects/Bracket' },
            file: path,
          },
          opening,
          projects.retain,
          undefined,
          id
        )
      }
      visit('main.kcl')
      const id = tabs.activeId.peek()
      const workspace = {
        id: 'manufacture',
        label: 'Manufacture',
        defaultScope: 'project' as const,
        defaultVersion: 1,
        layout: area('files', 'project'),
      }
      const disconnect = tabs.connectSelection(() => ({
        workspace,
        arrangement: createArrangement(workspace),
        tabId: id!,
        options: [workspace],
        select: vi.fn(),
      }))
      const navigation =
        change === 'open project' || change.startsWith('switch')
          ? tabs.selectProject({ localProjectPath: '/projects/Plate' })
          : tabs.closeTab()
      expect(save).toHaveBeenCalledWith(editor)
      expect(navigate).not.toHaveBeenCalled()
      if (change === 'switch project') tabs.visitHome('/home')
      if (change === 'rebind' || change === 'switch after rebind')
        visit('other.kcl', id)
      if (change === 'replace save provider')
        await services.replace(saving, [
          provide(editorSaveService, { ...provider }),
        ])
      state.value = { dirty: change === 'switch with new edits', saving: false }
      pending.resolve(undefined)
      await navigation
      disconnect()
      expect(navigate).toHaveBeenCalledTimes(
        change === 'finish normally' || change === 'open project' ? 1 : 0
      )
      expect(tabs.items.peek().some((tab) => tab.id === id)).toBe(
        change !== 'finish normally'
      )
    }
  )
  it.each([
    ['api', 'interface-project&scope=project'],
    ['interface-project', 'interface-project&scope=project'],
    ['design', 'design'],
    ['user.project.review', 'user.project.review&scope=project'],
    ['account', undefined],
    ['home.preview', undefined],
  ])('opens projects in the right tab from %s', async (source, destination) => {
    await services.replace(menuEntries, [workspaces])
    const navigate = vi.fn()
    services.required(routerService).connect(navigate)
    const tabs = services.required(workspaceTabsService)
    tabs.visitHome('/home')
    const definition = presets.find(
      ({ workspace }) => workspace.id === source
    )?.workspace
    const arrangement = createArrangement(
      definition ?? {
        id: source,
        label: 'Review',
        defaultScope: 'project',
        defaultVersion: 1,
        layout: area('tree', 'project', 'files'),
      }
    )
    tabs.connectSelection(() => ({
      tabId: 'home',
      workspace: arrangement.definition,
      arrangement,
      options: [arrangement.definition],
      select: vi.fn(),
    }))
    if (destination) await tabs.selectProject({ remoteProjectId: 'plate' })
    else await tabs.openProject({ remoteProjectId: 'plate' })
    expect(navigate).toHaveBeenCalledWith(
      '/project/plate?workspace=' + (destination ?? 'design'),
      {
        state: destination
          ? { workspaceTabId: 'home', replaceProject: true }
          : newWorkspaceTabHistory,
      }
    )
  })
  it.for([
    ['main.kcl', 'modeling', 'Modeling'],
    ['notes.txt', 'code', 'Text Editor'],
  ] as const)(
    'keeps the layout while the replacement entrypoint %s loads',
    async ([name, workspace, area], { onTestFinished }) => {
      await services.replace(menuEntries, [modelingArea])
      const session = openProject(
        'Bracket',
        ['part.kcl', name].map((file) => ({
          name: file,
          path: '/projects/Bracket/' + file,
          children: null,
        }))
      )
      const projects = services.required(projectSessionService)
      requireSuccess(
        projects.updateMetadata(session, {
          title: 'Bracket',
          defaultFile: name,
        })
      )
      const router = createFileRouter(
        session,
        '/local/%2Fprojects%2FBracket?file=part.kcl&workspace=modeling'
      )
      onTestFinished(() => router.dispose())
      render(
        <TestView service={services.required(routerService)} router={router} />
      )
      const tabs = services.required(workspaceTabsService)
      const pane = await screen.findByRole('region', { name: 'Modeling' })
      expect(within(pane).getByText('part.kcl')).toBeVisible()
      const tab = tabs.activeId.peek()
      const arrangement = tabs.selection.peek()?.arrangement
      const pending = Promise.withResolvers<Uint8Array>()
      readFile.mockReturnValueOnce(pending.promise)
      await act(async () => {
        requireSuccess(
          projects.applyFileMutation(session, {
            type: 'deleted',
            path: '/projects/Bracket/part.kcl',
          })
        )
      })
      await waitFor(() =>
        expect(readFile).toHaveBeenCalledWith('/projects/Bracket/' + name)
      )
      expect(tabs.activeId.peek()).toBe(tab)
      expect(tabs.selection.peek()?.workspace.id).toBe('modeling')
      expect(tabs.selection.peek()?.arrangement).toBe(arrangement)
      expect(screen.getByRole('region', { name: 'Modeling' })).toBe(pane)
      expect(within(pane).queryByText('part.kcl')).toBeNull()
      expect(within(pane).queryByText('Modeling scene')).toBeNull()
      await act(async () =>
        pending.resolve(new TextEncoder().encode('replacement'))
      )
      await waitFor(() =>
        expect(router.entry.search).toBe(
          '?file=' + name + '&workspace=' + workspace
        )
      )
      expect(tabs.activeId.peek()).toBe(tab)
      expect(tabs.selection.peek()?.workspace.id).toBe(workspace)
      if (workspace === 'modeling')
        expect(tabs.selection.peek()?.arrangement).toBe(arrangement)
      const replacement = await screen.findByRole('region', { name: area })
      expect(within(replacement).getByText(name)).toBeVisible()
    }
  )
  it('discards a slow file selection after switching tabs within the same project', async ({
    onTestFinished,
  }) => {
    await services.replace(menuEntries, [modelingArea])
    await services.replace(fileInputs, [
      provideWasmPromise(() =>
        Promise.resolve({
          import_file_extensions: () => [],
        } as unknown as ModuleType)
      ),
    ])
    const session = openProject(
      'Bracket',
      ['main.kcl', 'part.kcl', 'notes.md'].map((name) => ({
        name,
        path: '/projects/Bracket/' + name,
        children: null,
      }))
    )
    const router = createFileRouter(
      session,
      '/local/%2Fprojects%2FBracket?file=part.kcl&workspace=modeling'
    )
    onTestFinished(() => router.dispose())
    render(
      <TestView service={services.required(routerService)} router={router} />
    )
    const tabs = services.required(workspaceTabsService)
    await waitFor(() =>
      expect(tabs.selection.peek()?.workspace.id).toBe('modeling')
    )
    const original = selectedTab(tabs)!
    await act(() =>
      tabs.openProjectInNewTab(
        { localProjectPath: '/projects/Bracket' },
        'modeling'
      )
    )
    const other = selectedTab(tabs)!
    await act(() => tabs.selectTab(original))
    const user = userEvent.setup()
    const slow = Promise.withResolvers<Uint8Array>()
    const pending = vi.fn(() => slow.promise)
    readFile.mockImplementationOnce(pending)
    await user.click(
      await screen.findByRole('button', { name: 'Switch file, part.kcl' })
    )
    await user.click(await screen.findByRole('option', { name: 'notes.md' }))
    expect(pending).toHaveBeenCalled()
    await act(() => tabs.selectTab(other))
    await act(async () => {
      slow.resolve(new TextEncoder().encode('example'))
    })
    await waitFor(() =>
      expect(pendingFileOpen(session.signal).peek()).toBeUndefined()
    )
    expect(selectedTab(tabs)).toMatchObject({ id: other.id, file: 'main.kcl' })
  })
  it.for([
    ['modeling', 'main.kcl'],
    ['modeling', 'part.kcl'],
    ['code', 'notes.md'],
  ] as const)(
    'opens a separate Design tab for a project already open in %s on %s',
    async ([workspace, file], { onTestFinished }) => {
      await services.replace(menuEntries, [modelingArea])
      const session = openProject(
        'Bracket',
        ['main.kcl', 'part.kcl', 'notes.md'].map((name) => ({
          name,
          path: `/projects/Bracket/${name}`,
          children: null,
        }))
      )
      const search = `?file=${file}&workspace=${workspace}`
      const router = createFileRouter(
        session,
        `/local/%2Fprojects%2FBracket${search}`
      )
      onTestFinished(() => router.dispose())
      render(
        <TestView service={services.required(routerService)} router={router} />
      )
      const tabs = services.required(workspaceTabsService)
      await waitFor(() =>
        expect(tabs.selection.peek()?.workspace.id).toBe(workspace)
      )
      const original = selectedTab(tabs)
      if (!original) {
        throw new Error('Missing project tab')
      }
      const arrangement = tabs.selection.peek()?.arrangement
      const entry = { localProjectPath: '/projects/Bracket' }
      await act(() => tabs.openProjectInNewTab(entry, 'modeling'))
      const next = selectedTab(tabs)
      if (next?.scope !== 'project') {
        throw new Error('Missing Design file tab')
      }
      expect(next.id).not.toBe(original.id)
      expect(next.file).toBe('main.kcl')
      expect(next.opening).toBe(session)
      expect(tabs.selection.peek()?.workspace.id).toBe('modeling')
      expect(tabs.selection.peek()?.arrangement).not.toBe(arrangement)
      expect(tabs.items.peek()).toContain(original)
      await act(() => tabs.selectTab(original))
      expect(tabs.activeId.peek()).toBe(original.id)
      expect(tabs.selection.peek()?.arrangement).toBe(arrangement)
      expect(router.entry.search).toBe(search)
    }
  )
  it('opens each project’s entrypoint in the same Design tab and leaves empty projects unbound', async () => {
    await services.replace(menuEntries, [workspaces, modelingArea])
    const tabs = services.required(workspaceTabsService)
    const projects = services.required(projectSessionService)
    const bracket = createSession('Bracket', [
      { name: 'main.kcl', path: '/projects/Bracket/main.kcl', children: null },
    ])
    const plate = createSession('Plate', [
      { name: 'main.kcl', path: '/projects/Plate/main.kcl', children: null },
      { name: 'plate.kcl', path: '/projects/Plate/plate.kcl', children: null },
    ])
    plate.project.value.metadata.defaultFile = 'plate.kcl'
    const empty = createSession('Empty')
    const loader = (address: ProjectAddress, input: LoadInput) => {
      const project = [bracket, plate, empty].find(
        (session) =>
          address.type === 'local' &&
          session.project.peek().contents.path === address.path
      )
      if (!project) throw new Error('Unexpected project')
      return loadRouteEditor(
        projects.openProject(project.project.peek(), { reuse: true }),
        input
      )
    }
    const router = testNavigation(
      [
        ...[
          ...createWorkspaceRoutes({
            inputs: inputs(),
          }),
          { path: '/home', element: <p>Home</p> },
        ],
      ],
      { loadProject: loader, initialEntries: ['/home'] }
    )
    render(
      <TestView service={services.required(routerService)} router={router} />
    )
    tabs.visitHome('/home')
    const open = (name: string) =>
      act(async () => {
        await tabs.openProject({ localProjectPath: '/projects/' + name })
      })
    await open('Bracket')
    await waitFor(() =>
      expect(tabs.selection.peek()?.workspace.id).toBe('modeling')
    )
    const id = tabs.activeId.peek()
    expect(tabs.items.peek()).toHaveLength(2)
    const select = (name: string) =>
      act(() => tabs.selectProject({ localProjectPath: '/projects/' + name }))
    await select('Plate')
    expect(readFile).toHaveBeenCalledWith('/projects/Plate/plate.kcl')
    expect(tabs.activeId.peek()).toBe(id)
    expect(tabs.selection.peek()?.workspace.id).toBe('modeling')
    await select('Bracket')
    expect(tabs.items.peek()).toMatchObject([
      { scope: 'global' },
      { id, file: 'main.kcl' },
    ])
    await select('Empty')
    await waitFor(() =>
      expect(tabs.selection.peek()?.workspace.id).toBe('project')
    )
    expect(tabs.activeId.peek()).toBe(id)
    expect(tabs.items.peek()).toMatchObject([
      { scope: 'global' },
      {
        scope: 'project',
        href: '/local/%2Fprojects%2FEmpty?workspace=project',
      },
    ])
    router.dispose()
  })
  it('reopens the closed composer with the moved draft when the picker reuses a Home preview', async ({
    onTestFinished,
  }) => {
    const path = '/projects/Bracket'
    installLibrarySettings()
    function Preview() {
      const { text } = useComposerDraft(firstPromptKey(path))
      return <p>Draft: {text}</p>
    }
    await services.replace(menuEntries, [
      modelingArea,
      composerDrafts,
      provide(homeComposerPrompts, createComposerSessions()),
      contribute(homeProjectEntriesFacet, () => [
        {
          id: 'bracket',
          name: 'Bracket',
          source: 'local' as const,
          status: 'local' as const,
          localProjectPath: path,
          readWriteAccess: true,
        },
      ]),
      contribute(
        workspaceAreasFacet,
        (): AreaContribution => ({
          id: 'ttc',
          scope: 'project',
          label: 'Zookeeper',
          icon: 'sparkles',
          Component: Preview,
        })
      ),
    ])
    const session = openProject('Bracket', [
      { name: 'main.kcl', path: path + '/main.kcl', children: null },
    ])
    const projects = services.required(projectSessionService)
    const router = testNavigation(
      createWorkspaceRoutes({ inputs: inputs(), global: { settings: null } }),
      {
        initialEntries: [
          '/local/%2Fprojects%2FBracket?file=main.kcl&workspace=home.preview',
        ],
        loadProject: (_, input) =>
          loadRouteEditor(
            projects.openProject(session.project.peek(), { reuse: true }),
            input
          ),
      }
    )
    onTestFinished(() => router.dispose())
    render(
      <TestView service={services.required(routerService)} router={router} />
    )
    await screen.findByText('Draft:')
    const tabs = services.required(workspaceTabsService)
    const original = tabs.activeId.peek()
    const arrangement = tabs.selection.peek()!.arrangement
    const chat = leaves(arrangement.get()).find(
      (leaf) => leaf.areaId === 'ttc'
    )!
    act(() => arrangement.set(removeArea(arrangement.get(), chat.id)))
    expect(screen.queryByText('Draft:')).toBeNull()
    await act(() => tabs.openGlobal('home.dashboard'))
    expect(tabs.activeId.peek()).not.toBe(original)
    const drafts = services.required(composerDraftService).current.peek()
    drafts.get(firstPromptKey()).setText('Keep the chamfer')
    render(<HomeProjectPicker />)
    fireEvent.click(screen.getByRole('combobox', { name: 'Project' }))
    fireEvent.click(await screen.findByRole('option', { name: 'Bracket' }))
    await waitFor(() => expect(tabs.activeId.peek()).toBe(original))
    expect(drafts.get(firstPromptKey(path)).text()).toBe('Keep the chamfer')
    expect(screen.getByText('Draft: Keep the chamfer')).toBeVisible()
  })

  it.for(['modeling', 'project', 'code', 'custom'])(
    'reveals the saved chat in a collapsed or closed Design pane after leaving a Design draft (%s)',
    async (layout, { onTestFinished }) => {
      const sessions = createComposerSessions()
      await services.replace(menuEntries, [
        modelingArea,
        contribute(workspaceDefinitionsFacet, () => ({
          workspace: {
            id: 'custom',
            label: 'Reading',
            defaultScope: 'project' as const,
            defaultVersion: 1,
            fileRules: [{ kind: 'extension' as const, extension: '.md' }],
            layout: presets.find((item) => item.workspace.id === 'code')!
              .workspace.layout,
          },
          priority: 2,
        })),
        provide(homeComposerPrompts, sessions),
        contribute(
          workspaceAreasFacet,
          (): AreaContribution => ({
            id: 'ttc',
            scope: 'project',
            label: 'Zookeeper',
            icon: 'sparkles',
            Component: () => <p>Project conversation</p>,
          })
        ),
      ])
      const path = '/projects/Bracket'
      const file =
        layout === 'code' || layout === 'custom' ? 'notes.md' : 'main.kcl'
      const session = openProject(
        'Bracket',
        layout === 'project'
          ? []
          : [{ name: file, path: path + '/' + file, children: null }]
      )
      const projects = services.required(projectSessionService)
      if (layout === 'custom')
        projects.updateMetadata(session, {
          ...session.project.peek().metadata,
          defaultFile: file,
        })
      const router = testNavigation(
        createWorkspaceRoutes({ inputs: inputs(), global: { settings: null } }),
        {
          initialEntries: [
            layout === 'project'
              ? '/local/%2Fprojects%2FBracket?workspace=project&scope=project'
              : '/local/%2Fprojects%2FBracket?file=' +
                file +
                '&workspace=' +
                layout,
          ],
          loadProject: (_, input) =>
            loadRouteEditor(
              projects.openProject(session.project.peek(), { reuse: true }),
              input
            ),
        }
      )
      onTestFinished(() => router.dispose())
      render(
        <TestView service={services.required(routerService)} router={router} />
      )
      const tabs = services.required(workspaceTabsService)
      const collapse = await screen.findByRole('button', {
        name: 'Collapse Zookeeper',
      })
      if (layout === 'code') {
        const arrangement = tabs.selection.peek()!.arrangement
        const placement = leaves(arrangement.get()).find(
          (area) => area.areaId === 'ttc'
        )!
        act(() => arrangement.set(removeArea(arrangement.get(), placement.id)))
        expect(screen.queryByText('Project conversation')).toBeNull()
      } else fireEvent.click(collapse)
      const original = tabs.activeId.peek()
      await act(() => tabs.openGlobal({ kind: 'designDraft' }))
      const { result } = renderHook(useRecentChatNavigation)
      expect(result.current.inDesignDraft).toBe(true)
      await act(async () => {
        await result.current.openChat(
          {
            id: 'bracket',
            name: 'Bracket',
            source: 'local',
            status: 'local',
            localProjectPath: path,
            readWriteAccess: true,
          },
          'older'
        )
      })
      expect(tabs.activeId.peek()).toBe(original)
      expect(sessions.selection.peek()?.conversationId).toBe('older')
      expect(tabs.selection.peek()?.workspace.globalId).toBe('design')
      expect(screen.getByText('Project conversation')).toBeVisible()
    }
  )

  it.for(['file', 'workspace'])(
    'keeps a newer %s selection when a delayed New Chat transition finishes',
    async (choice, { onTestFinished }) => {
      await services.replace(menuEntries, [modelingArea, manufacture])
      const root = '/projects/Bracket/'
      const session = openProject(
        'Bracket',
        ['part.kcl', 'main.kcl'].map((name) => ({
          name,
          path: root + name,
          children: null,
        }))
      )
      const router = testNavigation(
        createWorkspaceRoutes({ inputs: inputs(), global: { settings: null } }),
        {
          initialEntries: [
            '/local/%2Fprojects%2FBracket?file=part.kcl&workspace=modeling',
          ],
          loadProject: (_, input) => loadRouteEditor(session, input),
        }
      )
      onTestFinished(() => router.dispose())
      render(
        <TestView service={services.required(routerService)} router={router} />
      )
      const tabs = services.required(workspaceTabsService)
      await waitFor(() =>
        expect(tabs.selection.peek()?.workspace.id).toBe('modeling')
      )
      const delayed = Promise.withResolvers<undefined>()
      const transition = vi
        .spyOn(tabTransition, 'transitionTab')
        .mockImplementationOnce(async (_tabs, _destination, navigate) => {
          await delayed.promise
          await navigate()
        })
      const opening = tabs.openGlobal({ kind: 'designDraft' })
      expect(transition).toHaveBeenCalledOnce()
      await act(async () => {
        const active = tabs.selection.peek()
        if (choice === 'file') active?.openFile?.(root + 'main.kcl')
        else await active?.select('manufacture')
      })
      const target =
        choice === 'file' ? 'file=main.kcl' : 'workspace=manufacture'
      await waitFor(() => expect(router.entry.search).toContain(target))
      await act(async () => {
        delayed.resolve(undefined)
        await opening
      })
      expect(router.entry.search).toContain(target)
      expect(tabs.items.peek().some(isDesignDraft)).toBe(false)
    }
  )

  it.for(['home.preview', 'modeling'])(
    'keeps the requested visit when a reply replaces the displayed file in %s',
    async (workspace, { onTestFinished }) => {
      await services.replace(menuEntries, [workspaces, modelingArea])
      const projects = services.required(projectSessionService)
      const first = openProject('Bracket', [
        {
          name: 'part.kcl',
          path: '/projects/Bracket/part.kcl',
          children: null,
        },
        {
          name: 'main.kcl',
          path: '/projects/Bracket/main.kcl',
          children: null,
        },
      ])
      const pending = Promise.withResolvers<undefined>()
      const router = testNavigation(
        createWorkspaceRoutes({ inputs: inputs() }),
        {
          initialEntries: [
            '/local/%2Fprojects%2FBracket?file=part.kcl&workspace=' + workspace,
          ],
          async loadProject(address, input) {
            if (
              address.type === 'local' &&
              address.path === '/projects/Plate'
            ) {
              await pending.promise
              input.signal.throwIfAborted()
              return loadRouteEditor(openProject('Plate'), input)
            }
            return loadRouteEditor(first, input)
          },
        }
      )
      onTestFinished(() => router.dispose())
      render(
        <TestView service={services.required(routerService)} router={router} />
      )
      const tabs = services.required(workspaceTabsService)
      await waitFor(() =>
        expect(tabs.selection.peek()?.workspace.id).toBe(workspace)
      )
      const { href, state } = chatDestination(
        tabs,
        { kind: 'local', path: '/projects/Plate' },
        workspace === 'home.preview'
      )
      const visit = router.navigate(href, { state })
      await act(async () => {
        requireSuccess(
          projects.applyFileMutation(first, {
            type: 'deleted',
            path: '/projects/Bracket/part.kcl',
          })
        )
      })
      await act(async () => {
        pending.resolve(undefined)
        await visit
      })
      expect(router.entry.pathname).toBe('/local/%2Fprojects%2FPlate')
      expect(
        projects.currentSession.peek()?.project.peek().metadata.title
      ).toBe('Plate')
    }
  )

  it('shows the renamed tab file on Back even when main.kcl also exists', async ({
    onTestFinished,
  }) => {
    await services.replace(menuEntries, [modelingArea])
    const root = '/projects/Bracket/'
    const projects = services.required(projectSessionService)
    const editors = services.required(editorsService)
    const tabs = services.required(workspaceTabsService)
    const opening = openProject(
      'Bracket',
      ['part.kcl', 'main.kcl'].map((name) => ({
        name,
        path: root + name,
        children: null,
      }))
    )
    for (const name of ['part.kcl', 'main.kcl']) {
      const editor = requireSuccess(editors.openEditor(root + name, name))
      requireSuccess(editors.createAreaGroup(editor))
    }
    const pathname = '/local/%2Fprojects%2FBracket'
    const router = testNavigation(
      [
        {
          scope: projectScope,
          element: <ProjectShell inputs={inputs()} session={opening} />,
        },
      ],
      {
        initialEntries: [
          {
            pathname,
            search: '?file=part.kcl&workspace=modeling',
            state: workspaceTabHistory('tab:part'),
          },
        ],
      }
    )
    onTestFinished(() => router.dispose())
    render(
      <TestView service={services.required(routerService)} router={router} />
    )
    await screen.findByRole('button', { name: 'Switch file, part.kcl' })
    await act(() =>
      router.navigate(pathname + '?file=main.kcl&workspace=modeling', {
        state: workspaceTabHistory('independent-tab:main'),
      })
    )
    await screen.findByRole('button', { name: 'Switch file, main.kcl' })
    act(() => {
      const editor = editors.editors
        .peek()
        .find((item) => item.src.peek() === root + 'part.kcl')!
      editors.setSource(editor.id, root + 'mount.kcl')
      requireSuccess(
        projects.applyFileMutation(opening, {
          type: 'renamed',
          source: root + 'part.kcl',
          destination: root + 'mount.kcl',
        })
      )
    })
    expect(
      tabs.items.peek().find((tab) => tab.id === 'tab:part')
    ).toMatchObject({ file: 'mount.kcl' })
    await act(() => router.navigate(-1))
    expect(tabs.activeId.peek()).toBe('tab:part')
    expect(router.entry.search).toContain('file=mount.kcl')
    expect(
      screen.getByRole('button', { name: 'Switch file, mount.kcl' })
    ).toBeVisible()
  })

  it('keeps the original file if a rename is undone before a switch is canceled', async ({
    onTestFinished,
  }) => {
    await services.replace(menuEntries, [modelingArea])
    const projects = services.required(projectSessionService)
    const editors = services.required(editorsService)
    const root = '/projects/Bracket/'
    const first = openProject(
      'Bracket',
      ['part.kcl', 'main.kcl'].map((name) => ({
        name,
        path: root + name,
        children: null,
      }))
    )
    const pending = Promise.withResolvers<undefined>()
    const router = testNavigation(
      [
        {
          scope: projectScope,
          element: <ProjectShell inputs={inputs()} session={first} />,
        },
        { path: '/slow', loader: () => pending.promise },
      ],
      {
        initialEntries: [
          '/local/%2Fprojects%2FBracket?file=part.kcl&workspace=modeling',
        ],
        loadProject: (_, input) => loadRouteEditor(first, input),
      }
    )
    onTestFinished(() => router.dispose())
    render(
      <TestView service={services.required(routerService)} router={router} />
    )
    await screen.findByRole('region', { name: 'Modeling' })
    const editor = editors.editors.peek()[0]
    const switching = router.navigate('/slow')
    const rename = (from: string, to: string) =>
      act(async () => {
        editors.setSource(editor.id, root + to)
        requireSuccess(
          projects.applyFileMutation(first, {
            type: 'renamed',
            source: root + from,
            destination: root + to,
          })
        )
      })
    await rename('part.kcl', 'renamed.kcl')
    await rename('renamed.kcl', 'part.kcl')
    await act(async () => {
      router.navigation.cancelPending()
      pending.resolve(undefined)
      await switching
    })
    expect(router.navigation.presentation.peek()?.failure).toBeUndefined()
    expect(router.entry.search).toContain('file=part.kcl')
    const pane = await screen.findByRole('region', { name: 'Modeling' })
    expect(within(pane).getByText('part.kcl')).toBeVisible()
  })

  it.for([false, true])(
    'keeps the original Home tab when Resume starts after the next preview was chosen (also in Design: %s)',
    async (inDesign, { onTestFinished }) => {
      const connections = createProjectConnections(new ProjectWriteLocks())
      const busy = signal(false)
      vi.spyOn(connections, 'forPath')
      vi.mocked(connections.forPath, { partial: true }).mockImplementation(
        (path) =>
          path === '/projects/Bracket' ? { hasPendingWork: busy } : undefined
      )
      onTestFinished(() => connections.dispose())
      await services.replace(menuEntries, [
        provide(projectConnectionsService, connections),
      ])
      const projects = services.required(projectSessionService)
      const tabs = services.required(workspaceTabsService)
      const visit = (path: string, id: string) => {
        const first = openProject(path, [])
        tabs.visitProject(
          {
            scope: 'project',
            project: { kind: 'local', path: '/projects/' + path },
            file: 'part.kcl',
          },
          first,
          projects.retain,
          'home.preview',
          id
        )
        return first
      }
      const first = visit('Bracket', 'home')
      if (inDesign) {
        tabs.visitProject(
          {
            scope: 'project',
            project: { kind: 'local', path: '/projects/Bracket' },
            file: 'main.kcl',
          },
          first,
          projects.retain,
          'modeling',
          'tab:design'
        )
        tabs.visitProject(
          {
            scope: 'project',
            project: { kind: 'local', path: '/projects/Bracket' },
            file: 'part.kcl',
          },
          first,
          projects.retain,
          'home.preview',
          'home'
        )
      }
      const { state } = chatDestination(
        tabs,
        { kind: 'local', path: '/projects/Plate' },
        true
      )
      if (!('workspaceTabId' in state)) throw new Error('Expected Home preview')
      busy.value = true
      visit('Plate', state.workspaceTabId)
      expect(first.signal.aborted).toBe(false)
      expect(tabs.items.peek()).toHaveLength(inDesign ? 3 : 2)
      expect(tabs.items.peek().find((tab) => tab.id === 'home')).toMatchObject({
        opening: first,
        file: 'part.kcl',
      })
    }
  )

  it.for(['with a file', 'without a file', 'for an unassigned draft'])(
    'preserves unsaved Home edits and reveals Chats in the new preview %s',
    async (destination, { onTestFinished }) => {
      await services.replace(menuEntries, [
        workspaces,
        modelingArea,
        saveExtension,
      ])
      const projects = services.required(projectSessionService)
      const editors = services.required(editorsService)
      const tabs = services.required(workspaceTabsService)
      const router = testNavigation(
        createWorkspaceRoutes({ inputs: inputs(), global: { settings: null } }),
        {
          initialEntries: ['/home'],
          loadProject(address, input) {
            if (address.type !== 'local')
              throw new Error('Expected local project')
            const path = address.path
            const opening = projects.openProject(
              {
                contents: {
                  name: fsZds.basename(path),
                  path,
                  children:
                    path === '/projects/Plate' &&
                    destination === 'without a file'
                      ? []
                      : [
                          {
                            name: 'main.kcl',
                            path: path + '/main.kcl',
                            children: null,
                          },
                        ],
                },
                metadata: {
                  title: fsZds.basename(path),
                  readWriteAccess: true,
                },
              },
              { reuse: true }
            )
            return loadRouteEditor(opening, input)
          },
        }
      )
      onTestFinished(() => router.dispose())
      render(
        <TestView service={services.required(routerService)} router={router} />
      )
      const chat = (path: string) =>
        act(async () => {
          const { href, state } = chatDestination(
            tabs,
            { kind: 'local', path },
            true
          )
          await router.navigate(href, {
            state:
              path === '/projects/Plate'
                ? {
                    ...state,
                    revealArea: tabs.requestArea(href, 'zookeeper.recent', {
                      keepVisibleIn: 'home.preview',
                    }),
                  }
                : state,
          })
        })
      await chat('/projects/Bracket')
      const first = projects.currentSession.peek()!
      const finishReply = requireSuccess(projects.retain(first))
      const editor = editors.editors.peek()[0]
      act(() => editor.dispatch({ changes: { from: 0, insert: 'unsaved ' } }))
      expect(
        services.required(editorSaveService).state(editor).peek().dirty
      ).toBe(true)
      if (destination === 'for an unassigned draft') {
        const href = '/home?workspace=home.dashboard'
        const id = homeTabId(tabs)
        await act(async () => {
          projects.suspend()
          await router.navigate(href, {
            state: {
              workspaceTabId: id,
              revealArea: tabs.requestArea(href, 'zookeeper.recent', {
                keepVisibleIn: 'home.dashboard',
              }),
            },
          })
        })
        expect(tabs.activeId.peek()).not.toBe(id)
      } else {
        await chat('/projects/Plate')
        expect(
          projects.currentSession.peek()?.project.peek().metadata.title
        ).toBe('Plate')
        expect(router.entry.state?.workspaceTabId).toBe(tabs.activeId.peek())
      }
      act(finishReply)
      expect(editor.signal.aborted).toBe(false)
      expect(await screen.findByText('Saved conversations')).toBeVisible()
      await chat('/projects/Bracket')
      expect(projects.currentSession.peek()).toBe(first)
      expect(editors.areaGroupsForProject(first)[0].editor).toBe(editor)
      expect(editor.contents.peek()).toBe('unsaved loaded contents')
      expect(
        tabs.items
          .peek()
          .filter((tab) => tab.scope === 'project' && tab.opening === first)
      ).toHaveLength(1)
    }
  )

  it('restores the first project’s unsaved file and undo history after switching between identical filenames', async () => {
    const projects = services.required(projectSessionService)
    const editors = services.required(editorsService)
    const local = (address: ProjectAddress) => {
      const path = address.type === 'local' ? address.path : ''
      const name = fsZds.basename(path)
      const file = path + '/notes.md'
      const project = createSession(name, [
        { name: 'notes.md', path: file, children: null },
      ]).project.peek()
      const opening = projects.openProject(project, { reuse: true })
      if (!editors.areaGroupsForProject(opening).length) {
        const editor = requireSuccess(editors.openEditor(file, name))
        requireSuccess(editors.createAreaGroup(editor))
      }
      return opening
    }
    const router = testNavigation(
      [
        ...createWorkspaceRoutes({
          inputs: inputs(),
        }),
      ],
      {
        loadProject: local,
        initialEntries: ['/local/%2Fprojects%2FFirst?file=notes.md'],
      }
    )
    render(
      <TestView service={services.required(routerService)} router={router} />
    )
    await screen.findByRole('link', { name: 'First' })
    const original = editors.editors.peek()[0]
    const first = projects.currentSession.peek()
    act(() => original.dispatch({ changes: { from: 0, insert: 'edited ' } }))
    await act(() =>
      router.navigate('/local/%2Fprojects%2FSecond?file=notes.md', {
        state: newWorkspaceTabHistory,
      })
    )
    expect(editors.editors.peek().map((e) => e.contents.peek())).toEqual([
      'edited First',
      'Second',
    ])
    const link = await screen.findByRole('link', { name: 'First' })
    await userEvent.click(link)
    await vi.waitFor(() => expect(projects.currentSession.peek()).toBe(first))
    expect(original.contents.peek()).toBe('edited First')
    act(() => {
      original.undo()
    })
    expect(original.contents.peek()).toBe('First')
    router.dispose()
  })
  it('retains the project and its working buffer through Home and Back', async () => {
    const projects = services.required(projectSessionService)
    const editors = services.required(editorsService)
    const project = createSession('Bracket', [
      { name: 'notes.md', path: '/projects/Bracket/notes.md', children: null },
    ]).project.peek()
    const loader = () => {
      const opening = projects.openProject(project, { reuse: true })
      if (!editors.areaGroupsForProject(opening).length) {
        const editor = requireSuccess(
          editors.openEditor('/projects/Bracket/notes.md', 'notes')
        )
        requireSuccess(editors.createAreaGroup(editor))
      }
      return opening
    }
    const router = testNavigation(
      [
        ...[
          ...createWorkspaceRoutes({
            inputs: inputs(),
          }),
          {
            path: '/home',
            loader: () => {
              projects.suspend()
              return undefined
            },
            element: <p>Home</p>,
          },
        ],
      ],
      {
        loadProject: loader,
        initialEntries: [
          '/local/%2Fprojects%2FBracket?file=notes.md&workspace=modeling',
        ],
      }
    )
    render(
      <TestView service={services.required(routerService)} router={router} />
    )
    await screen.findByRole('link', { name: 'Bracket' })
    const original = editors.editors.peek()[0]
    expect(router.entry.search).toContain('workspace=code')
    const store = services.required(workspaceTabsService)
    const current = store.items
      .peek()
      .find((item) => item.id === store.activeId.peek())
    expect(current?.href).toContain('workspace=code')
    expect(current?.preferred).toBe('modeling')
    act(() => {
      original.dispatch({ changes: { from: 0, insert: 'unsaved ' } })
    })
    await act(async () => {
      await router.navigate('/home')
    })
    expect(original.signal.aborted).toBe(false)
    await act(async () => {
      await router.navigate(-1)
    })
    expect(editors.editors.peek()).toEqual([original])
    expect(services.required(workspaceTabsService).items.peek()).toHaveLength(2)
    expect(original.contents.peek()).toBe('unsaved notes')
    const tabs = services.required(workspaceTabsService)
    const first = tabs.activeId.peek() ?? ''
    const url = router.entry.pathname + router.entry.search
    await act(async () => {
      await router.navigate(url, { state: newWorkspaceTabHistory })
    })
    const second = tabs.activeId.peek() ?? ''
    expect(second).toBe(first)
    const strip = within(
      screen.getByRole('navigation', { name: 'Workspace tabs' })
    )
    expect(strip.getAllByRole('link', { name: 'Bracket' })).toHaveLength(1)
    expect(screen.getByTestId('app-header')).not.toHaveTextContent('notes.md')
    expect(screen.queryByTestId('project-sidebar-menu')).toBeNull()
    expect(tabs.activeId.peek()).toBe(second)
    await act(async () => {
      await router.navigate(url, { state: workspaceTabHistory(first) })
    })
    await waitFor(() => expect(tabs.activeId.peek()).toBe(first))
    expect(tabs.items.peek()).toHaveLength(2)
    expect(tabs.presentation(first, original.id)?.editor).toBe(original)
    await act(async () => {
      await router.navigate('/local/%2Fprojects%2FBracket?workspace=project', {
        state: workspaceTabHistory(second),
      })
    })
    expect(tabs.activeId.peek()).toBe(second)
    expect(tabs.items.peek().map((item) => item.scope)).toEqual([
      'global',
      'project',
    ])
    router.dispose()
  })
  it('keeps the header visible while Home navigation closes a cloud session', async () => {
    const projects = services.required(projectSessionService)
    const project = createSession('Cloud project').project.value
    projects.openProject({
      ...project,
      version: undefined,
      storage: { type: 'cloud', projectId: 'cloud-id' },
    })
    let finishHome!: () => void
    const homeReady = new Promise<void>((resolve) => {
      finishHome = resolve
    })
    const router = testNavigation(
      [
        { scope: projectScope, element: <WorkspaceRoute inputs={inputs()} /> },
        {
          path: '/home',
          loader: async () => {
            projects.closeProject()
            await homeReady
            return undefined
          },
          element: <h1>Project library</h1>,
        },
      ],
      { initialEntries: ['/project/cloud-id'] }
    )
    render(
      <TestView service={services.required(routerService)} router={router} />
    )
    expect(await screen.findByTestId('app-header')).toHaveClass('bg-2', 'h-9')
    expect(screen.getByTestId('app-header')).not.toHaveClass('border-b')
    await act(async () => {
      fireEvent.click(screen.getByRole('link', { name: 'Projects' }))
    })
    expect(projects.currentSession.value).toBeUndefined()
    expect(router.entry.pathname).toBe('/project/cloud-id')
    expect(screen.getByTestId('app-header')).toBeVisible()
    expect(screen.getByTestId('app-header')).toHaveClass('bg-2', 'h-9')
    expect(screen.getByTestId('app-header')).not.toHaveClass('border-b')
    expect(screen.getByRole('status')).toHaveTextContent(
      'Loading Design Studio...'
    )
    expect(
      screen.queryByTestId('project-sidebar-toggle')
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('main', { name: 'Editor views' })
    ).not.toBeInTheDocument()
    await act(async () => {
      finishHome()
    })
    expect(
      screen.getByRole('heading', { name: 'Project library' })
    ).toBeVisible()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })
  it('shows the workspace and follows the project session selection', async ({
    onTestFinished,
  }) => {
    openProject('First')
    const router = testNavigation(
      [{ scope: projectScope, element: <WorkspaceRoute inputs={inputs()} /> }],
      { initialEntries: ['/project/first'] }
    )
    onTestFinished(() => router.dispose())
    render(<TestView router={router} />)
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'First',
      })
    ).toBeInTheDocument()
    expect(
      await screen.findByRole('main', {
        name: 'Editor views',
      })
    ).toBeInTheDocument()
    act(() => {
      openProject('Second')
    })
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'Second',
      })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('heading', {
        level: 1,
        name: 'First',
      })
    ).not.toBeInTheDocument()
  })
  it('opens and collapses Recent Chats in a project', async () => {
    const user = userEvent.setup()
    const session = services
      .required(projectSessionService)
      .openProject(createSession('Bracket').project.value)
    render(
      <TestNavigation>
        <ProjectShell inputs={inputs()} session={session} />
      </TestNavigation>
    )
    await user.click(
      await screen.findByRole('button', { name: 'Expand Recent Chats' })
    )
    expect(await screen.findByText('Saved conversations')).toBeVisible()
    await user.click(
      screen.getByRole('button', { name: 'Collapse Recent Chats' })
    )
    expect(screen.queryByText('Saved conversations')).toBeNull()
    await user.click(
      screen.getByRole('button', { name: 'Expand Recent Chats' })
    )
    expect(await screen.findByText('Saved conversations')).toBeVisible()
  })

  it('follows the active file in the project header', async () => {
    const project = createSession('Bracket').project.value
    const session = services.required(projectSessionService).openProject({
      ...project,
      version: undefined,
      storage: { type: 'cloud', projectId: 'bracket' },
    })
    const editors = services.required(editorsService)
    const root = requireSuccess(
      editors.createAreaGroup(
        requireSuccess(editors.openEditor('/projects/Bracket/main.kcl', 'one'))
      )
    )
    const nested = requireSuccess(
      editors.createAreaGroup(
        requireSuccess(
          editors.openEditor('/projects/Bracket/parts/side.kcl', 'two')
        )
      )
    )
    render(
      <TestNavigation>
        <ProjectShell inputs={inputs()} session={session} />
      </TestNavigation>
    )
    const header = await screen.findByTestId('project-sidebar-toggle')
    expect(header).toHaveTextContent('Bracket /../ side.kcl')

    act(() => editors.revealArea(root.id))
    await waitFor(() =>
      expect(screen.getByTestId('project-sidebar-toggle')).toHaveTextContent(
        'Bracket / main.kcl'
      )
    )
    act(() => editors.revealArea(nested.id))
    await waitFor(() =>
      expect(screen.getByTestId('project-sidebar-toggle')).toHaveTextContent(
        'Bracket /../ side.kcl'
      )
    )
  })

  it('offers compatible file, project and global types in the Files header and rebinds the selected placement', async () => {
    const user = userEvent.setup()
    await services.replace(menuEntries, [
      contribute(workspaceAreasFacet, () => ({
        id: 'account',
        label: 'Account',
        scope: 'global' as const,
        icon: 'person' as const,
        Component: () => <p>Account overview</p>,
      })),
    ])
    const project = createSession('Bracket', [
      { name: 'main.kcl', path: '/projects/Bracket/main.kcl', children: null },
    ])
    const projects = services.required(projectSessionService)
    const session = projects.openProject(project.project.value)
    const editors = services.required(editorsService)
    const files = createProjectPaneFiles(
      session,
      projects,
      editors,
      services.required(fileOperationsService)
    )
    await files.open('/projects/Bracket/main.kcl')
    render(
      <TestNavigation>
        <ProjectShell inputs={inputs()} session={session} />
      </TestNavigation>
    )
    const panel = within(
      await screen.findByRole('region', { name: 'Project Files' })
    )
    await user.click(panel.getByRole('button', { name: 'Show area types' }))
    const options = screen.getAllByRole('option')
    const index = (name: string) =>
      options.indexOf(screen.getByRole('option', { name }))
    expect(index('Text Editor')).toBeLessThan(index('Project Files'))
    expect(index('Project Files')).toBeLessThan(index('Account'))
    await user.click(screen.getByRole('option', { name: 'Account' }))
    expect(panel.getByText('Account overview')).toBeVisible()
    expect(
      screen.getByRole('region', { name: 'Text Editor' })
    ).toContainElement(codeSurface(editors, editors.editors.value[0]).dom)
    const code = within(screen.getByRole('region', { name: 'Text Editor' }))
    await user.click(code.getByRole('button', { name: 'Show area types' }))
    await user.click(screen.getByRole('option', { name: 'Project Files' }))
    expect(screen.getByTestId('app-header-project-name')).toHaveTextContent(
      'Bracket'
    )
  })

  it('shows the files of the bound project in Modeling before a file is selected', async () => {
    const wasm = Promise.resolve({
      import_file_extensions: () => ['step'],
    } as ModuleType)
    await services.replace(menuEntries, [
      contribute(wasmPromiseFacet, () => wasm),
    ])
    const session = openProject('Bracket', [
      { name: 'main.kcl', path: '/projects/Bracket/main.kcl', children: null },
      { name: 'notes.md', path: '/projects/Bracket/notes.md', children: null },
      {
        name: 'part.step',
        path: '/projects/Bracket/part.step',
        children: null,
      },
    ])
    await act(async () => {
      render(
        <TestNavigation>
          <ProjectShell inputs={inputs()} session={session} />
        </TestNavigation>
      )
      await wasm
    })
    const files = within(
      await screen.findByRole('tree', { name: 'Files Explorer' })
    )
    expect(await files.findByText('main.kcl')).toBeVisible()
    expect(files.getByText('notes.md')).toBeVisible()
    expect(files.getByRole('treeitem', { name: 'part.step' })).toContainElement(
      files.getByLabelText('box')
    )
    expect(services.required(editorsService).editors.peek()).toHaveLength(0)
  })

  it('reveals an opened document and preserves its buffer when the workspace remounts', async () => {
    const project = createSession('Bracket', [
      {
        name: 'main.kcl',
        path: '/projects/Bracket/main.kcl',
        children: null,
      },
    ])
    const session = services
      .required(projectSessionService)
      .openProject(project.project.value)
    const workspace = render(
      <TestNavigation>
        <ProjectShell inputs={inputs()} session={session} />
      </TestNavigation>
    )
    expect(
      await screen.findByRole('button', { name: 'Collapse Project Files' })
    ).toBeInTheDocument()
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument()
    const files = createProjectPaneFiles(
      session,
      services.required(projectSessionService),
      services.required(editorsService),
      services.required(fileOperationsService)
    )
    await act(async () => files.open('/projects/Bracket/main.kcl'))
    const editor = services.required(editorsService).editors.value[0]
    expect(editor.contents.value).toBe('loaded contents')
    expect(readFile).toHaveBeenCalledWith('/projects/Bracket/main.kcl')
    expect(screen.getByRole('main', { name: 'Editor views' })).toContainElement(
      codeSurface(services.required(editorsService), editor).dom
    )
    const destroy = vi.spyOn(
      codeSurface(services.required(editorsService), editor),
      'destroy'
    )
    workspace.unmount()
    expect(destroy).not.toHaveBeenCalled()
    render(
      <TestNavigation>
        <ProjectShell inputs={inputs()} session={session} />
      </TestNavigation>
    )
    await waitFor(() =>
      expect(
        screen.getByRole('main', { name: 'Editor views' })
      ).toContainElement(
        codeSurface(services.required(editorsService), editor).dom
      )
    )
  })
})

vi.mock('@src/lib/home/Libraries', () => ({
  default: () => <p>Project browser</p>,
}))
vi.mock('@src/lib/home/Welcome', () => ({ default: () => <p>Welcome</p> }))
