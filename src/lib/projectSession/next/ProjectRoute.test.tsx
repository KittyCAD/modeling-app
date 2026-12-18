import { editorSaveService } from '@src/lib/save/registry/contract'
import { WorkspaceSettings } from '@src/lib/workspaces/WorkspaceSettings'
import { wasmPromiseFacet } from '@src/registry/contracts/wasm'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import {
  keymapFacet,
  matchKeymapKeystrokes,
} from '@src/registry/contracts/keymap'
import { useState } from 'react'
import userEvent from '@testing-library/user-event'
import { area } from '@src/lib/workspaces/presets'
import { createArrangement, type Layout } from '@src/lib/workspaces/layout'
import { HomeWorkspace, WorkspaceHost } from '@src/lib/workspaces/WorkspaceHost'
import { HomeAppHeader } from '@src/routes/HomeAppHeader'
import '@src/lib/projectSession/next/testFeature'
import {
  newWorkspaceTabHistory,
  workspaceTabHistory,
} from '@src/lib/workspaces/tabs'
import homeAreas from '@src/lib/home/registry'
import designAreas from '@src/lib/designAreas/registry'
import { Setting } from '@src/lib/settings/Setting'
import type { ProjectLibrarySetting } from '@src/lib/projectLibraries'
import analysis from '@src/lib/analysis/registry'
import manufacture from '@src/lib/manufacturing/registry'
import apiAreas from '@src/lib/apiAccount/registry'
import projectExplorer from '@src/lib/projectExplorer/registry'
import workspaces, { presets } from '@src/lib/workspaces/registry'
import {
  workspaceAreasFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import { homeComposerArea } from '@src/lib/zookeeper/registry/area'
import { recentChatsArea } from '@src/lib/zookeeper/registry/recentChats'
import { settingsService } from '@src/registry/contracts/settings'
import {
  commandsFacet,
  commandSystemService,
  type CommandSystemService,
} from '@src/registry/contracts/commands'
import { createTestSettings } from '@src/lib/kcl/testFixtures'
import { modelingTestContext } from '@src/lib/kcl/modeling/testContext'
import { modelingViewContextsService } from '@src/lib/kcl/registry/contract'
import { projectShellInputs } from '@src/lib/projectSession/next/shellInputs'
import { LegacyAppHeader } from '@src/lib/appHeader/registry/LegacyAppHeader'
import { RouterServiceSync } from '@src/registry/extensions/router/RouterServiceSync'
import { createProjectOperations } from '@src/lib/projectSession/projectOperations'
import { projectOperationsService } from '@src/registry/contracts/fileOperations'
import { createRouterRegistryService } from '@src/registry/extensions/router'
import { routerService } from '@src/registry/contracts/router'
import {
  projectMenuItemsFacet,
  type ProjectMenuItem,
} from '@src/lib/projectSession/next/projectMenu'
import { statusBarGlobalItemsFacet } from '@src/registry/contracts/statusBar'
import { settingsStatusBarItem } from '@src/lib/settings/registry'
import { buildDialogReturnUrl, PATHS } from '@src/lib/routePaths'
// eslint-disable-next-line zds/no-react-router-hooks -- The dialog stub exercises real route-close navigation.
import { useNavigate, useLocation } from 'react-router-dom'
import { createProjectShellRoutes } from '@src/lib/projectSession/next/routes'
import { codeSurface, requireSuccess } from '@src/lib/editors/testViews'
import accountMenu from '@src/lib/auth/registry/accountMenu'
import appLogoExtension from '@src/lib/appLogo/registry'
import {
  autoUpdateDownloadProgressSignal,
  autoUpdateReadySignal,
} from '@src/lib/autoUpdate'
import * as desktop from '@src/lib/isDesktop'
import { signal } from '@preact/signals-core'
import { contribute, factory, Registry, provide, slot } from 'plankton'
import { createProjectPaneFiles } from '@src/lib/projectSession/next/ProjectFilesPane'
import editorsExtension from '@src/lib/editors/registry'
import markdownExtension from '@src/lib/markdown/registry'
import { editorsService } from '@src/lib/editors/registry/contract'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
import { createProjectSessionExtension } from '@src/lib/projectSession/registry'
import type { Project } from '@src/lib/projectSession/next/types'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { ProjectRoute } from '@src/lib/projectSession/next/ProjectRoute'
import { ProjectView } from '@src/lib/projectSession/next/ProjectView'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import {
  createMemoryRouter,
  MemoryRouter,
  Outlet,
  RouterProvider,
} from 'react-router-dom'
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
const registry = vi.hoisted(() => ({
  get: vi.fn(),
  required: vi.fn(),
  optional: vi.fn(),
  observe: vi.fn(),
}))
const commands = vi.hoisted(() => ({
  send: vi.fn(),
}))
// "Next"-era panes can access ordinary editor views, but no modeling singleton.
vi.mock('@src/lib/boot', () => ({
  useApp: () => ({
    registry,
    commands,
  }),
}))
vi.mock('@src/routes/Home', () => ({
  DockedLibraries: () => <div>Docked project browser</div>,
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
  const navigate = useNavigate()
  const location = useLocation()
  return (
    <section role="dialog" aria-label="Settings">
      <button
        onClick={() =>
          void navigate(
            buildDialogReturnUrl(
              location.pathname,
              PATHS.SETTINGS,
              location.search
            )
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
describe('project screen', () => {
  const inputs = () => projectShellInputs(services)
  let services: Registry
  const openProject = (
    title: string,
    files?: Project['contents']['children']
  ) =>
    services
      .required(projectSessionService)
      .openProject(createSession(title, files).project.value)
  let menuEntries: ReturnType<typeof slot>
  const readFile = vi.fn(async (_src: string) =>
    new TextEncoder().encode('loaded contents')
  )
  beforeAll(async () => {
    await moduleFsViaModuleImport({
      type: StorageName.NodeFS,
      options: {},
    })
  })
  beforeEach(async () => {
    vi.clearAllMocks()
    services = new Registry()
    menuEntries = slot([])
    await services.configure([
      menuEntries,
      homeAreas,
      contribute(workspaceAreasFacet, () => homeComposerArea),
      apiAreas,
      projectExplorer,
      editorsExtension,
      accountMenu,
      appLogoExtension,
      settingsStatusBarItem,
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
      provide(routerService, createRouterRegistryService()),
      provide(authService, {
        user: signal(undefined),
        useUser: () => undefined,
        hasMultipleSignedInEnvironments: async () => false,
        isLoggedIn: signal(false),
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
            const operations = { ...testFileOperations, readFile }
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
    autoUpdateDownloadProgressSignal.value = null
    autoUpdateReadySignal.value = null
    vi.restoreAllMocks()
    await services.dispose()
  })
  it.each([
    '/project/cloud-id',
    '/local/%2Fprojects%2FBracket',
    '/project/cloud-id?pool=existing',
    '/local/%2Fprojects%2FBracket?pool=existing',
  ])(
    'keeps the project, editor, and history when settings opens from the account or Help menu in %s',
    async (path) => {
      const initial = new URL(path, 'https://app.zoo.dev')
      const projects = services.required(projectSessionService)
      const loader = vi.fn(() =>
        projects.openProject(createSession('Bracket').project.value)
      )
      const router = createMemoryRouter(
        [
          {
            element: (
              <>
                <RouterServiceSync router={services.required(routerService)} />
                <Outlet />
              </>
            ),
            children: createProjectShellRoutes({
              inputs: inputs(),
              project: loader,
              local: loader,
            }),
          },
          {
            path: '/home/settings',
            loader: () => {
              projects.closeProject()
              return null
            },
            element: <p>Home settings</p>,
          },
        ],
        { initialEntries: [path] }
      )
      render(<RouterProvider router={router} />)
      await screen.findByTestId('user-sidebar-toggle')
      const opening = projects.currentSession.value
      const editors = services.required(editorsService)
      const editor = requireSuccess(editors.openEditor(undefined, 'original'))
      editor.dispatch({ changes: { from: 0, to: 8, insert: 'unsaved' } })
      const view = codeSurface(editors, editor)
      const destroy = vi.spyOn(view, 'destroy')
      try {
        for (const [menu, item, tab] of [
          ['user-sidebar-toggle', 'User settings', 'user'],
          ['user-sidebar-toggle', 'Keyboard shortcuts', 'keybindings'],
          ['help-button', 'Keyboard shortcuts', 'keybindings'],
        ] as const) {
          fireEvent.click(screen.getByTestId(menu))
          fireEvent.click(
            screen.getByRole('button', { name: new RegExp(item) })
          )
          expect(
            await screen.findByRole('dialog', { name: 'Settings' })
          ).toBeVisible()
          expect(router.state.location.pathname).toBe(
            initial.pathname + '/settings'
          )
          expect(
            new URLSearchParams(router.state.location.search).get('pool')
          ).toBe(initial.searchParams.get('pool'))
          expect(
            new URLSearchParams(router.state.location.search).get('tab')
          ).toBe(tab)
          expect(projects.currentSession.value).toBe(opening)
          expect(opening?.signal.aborted).toBe(false)
          fireEvent.click(
            screen.getByRole('button', { name: 'Close settings' })
          )
          await vi.waitFor(() =>
            expect(
              router.state.location.pathname + router.state.location.search
            ).toBe(path)
          )
        }
        expect(loader).toHaveBeenCalledTimes(1)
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
    (path) => {
      const navigation = services.required(routerService)
      const navigate = vi.fn()
      navigation.setNavigate(navigate)
      navigation.setLocation({
        pathname: path,
        search: '?pool=existing&tab=user',
        hash: '',
        state: null,
        key: 'menu',
      })
      render(
        <MemoryRouter>
          <ProjectView inputs={inputs()} session={openProject('Bracket')} />
        </MemoryRouter>
      )
      fireEvent.click(screen.getByRole('button', { name: 'Bracket' }))
      fireEvent.click(screen.getByRole('button', { name: 'Project settings' }))
      expect(navigate).toHaveBeenCalledWith(
        path + '/settings?pool=existing&tab=project',
        undefined
      )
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
      <MemoryRouter>
        <ProjectView inputs={inputs()} session={openProject('Bracket')} />
      </MemoryRouter>
    )
    fireEvent.click(screen.getByRole('button', { name: 'Bracket' }))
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
      <MemoryRouter>
        <LegacyAppHeader />
      </MemoryRouter>
    )

    expect(screen.getByRole('link', { name: 'Projects' })).toBeVisible()
    expect(
      screen.queryByRole('button', { name: 'Bracket' })
    ).not.toBeInTheDocument()
  })
  it('keeps a retired shell from showing another project’s menu', () => {
    const session = openProject('First')
    render(
      <MemoryRouter>
        <ProjectView inputs={inputs()} session={session} />
      </MemoryRouter>
    )
    expect(screen.getByRole('button', { name: 'First' })).toBeVisible()
    act(() => {
      openProject('Second')
    })
    expect(
      screen.queryByRole('button', { name: 'First' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Second' })
    ).not.toBeInTheDocument()
  })
  it('opens the project and account menus without a legacy modeling context', () => {
    render(
      <MemoryRouter>
        <ProjectView inputs={inputs()} session={openProject('Bracket')} />
      </MemoryRouter>
    )
    fireEvent.click(screen.getByRole('button', { name: 'Bracket' }))
    const menu = within(screen.getByTestId('project-sidebar-menu'))
    expect(menu.getAllByRole('separator')).toHaveLength(2)
    expect(menu.getByRole('link', { name: 'Go to Home' })).toHaveAttribute(
      'href',
      '/home'
    )
    expect(
      menu.queryByRole('button', { name: 'Open editor' })
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Bracket' }))
    expect(screen.queryByTestId('project-sidebar-menu')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('user-sidebar-toggle'))
    expect(
      screen.getByRole('button', { name: /User settings/ })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: /Manage Zoo account/ })
    ).toBeInTheDocument()
  })
  it('shows the status bar by default and responds to the layout preference without reopening the project', async () => {
    const session = openProject('Bracket')
    const router = createMemoryRouter(
      [
        {
          path: '/project/:id',
          element: <ProjectView inputs={inputs()} session={session} />,
        },
      ],
      { initialEntries: ['/project/cloud-id'] }
    )
    render(<RouterProvider router={router} />)
    const preference =
      services.required(settingsService).current.value.layout
        .alwaysShowStatusBar
    const settingsLink = await screen.findByTestId('settings-link')
    expect(settingsLink).toBeVisible()
    settingsLink.focus()
    act(() => {
      preference.user = false
    })
    expect(settingsLink).toHaveFocus()
    act(() => {
      preference.user = undefined
    })
    expect(screen.getByTestId('settings-link')).toBeVisible()
    router.dispose()
  })
  it.each(['/project/cloud-id', '/local/%2Fprojects%2FBracket'])(
    'opens Settings from the global status bar without replacing the project in %s',
    async (path) => {
      const projects = services.required(projectSessionService)
      const loader = vi.fn(() =>
        projects.openProject(createSession('Bracket').project.value)
      )
      const router = createMemoryRouter(
        createProjectShellRoutes({
          inputs: inputs(),
          project: loader,
          local: loader,
        }),
        { initialEntries: [path + '?pool=existing'] }
      )
      try {
        render(<RouterProvider router={router} />)
        const link = await screen.findByTestId('settings-link')
        const opening = projects.currentSession.value
        fireEvent.click(link)
        expect(
          await screen.findByRole('dialog', { name: 'Settings' })
        ).toBeVisible()
        expect(router.state.location.pathname).toBe(path + '/settings')
        expect(router.state.location.search).toBe('?pool=existing')
        expect(projects.currentSession.value).toBe(opening)
        expect(opening?.signal.aborted).toBe(false)
        expect(loader).toHaveBeenCalledTimes(1)
      } finally {
        router.dispose()
      }
    }
  )
  it('offers the environment and endpoint commands from the project footer', () => {
    vi.stubEnv('VITE_ZOO_BASE_DOMAIN', 'zoo.dev')
    vi.stubEnv('VITE_KITTYCAD_WEBSOCKET_URL', 'wss://engine.example.test')
    vi.stubEnv('VITE_ZOOKEEPER_WEBSOCKET_URL', 'wss://chat.example.test')
    try {
      render(
        <MemoryRouter>
          <ProjectView inputs={inputs()} session={openProject('Bracket')} />
        </MemoryRouter>
      )
      const footer = within(screen.getByRole('contentinfo'))
      fireEvent.click(footer.getByTestId('environment-subdomain-bar'))
      fireEvent.click(
        within(footer.getByTestId('environment')).getByRole('button')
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
        const row = footer.getByText(label).closest('li')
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

  it('shows update progress and offers a restart when the desktop update is ready', () => {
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
        <MemoryRouter>
          <ProjectView inputs={inputs()} session={createSession('Bracket')} />
        </MemoryRouter>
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
      expect(screen.getByText('Update 50%')).toBeInTheDocument()
      act(() => {
        autoUpdateReadySignal.value = { version: '1.2.3' }
      })
      expect(screen.queryByText('Update 50%')).not.toBeInTheDocument()
      fireEvent.click(
        screen.getByRole('button', {
          name: 'Restart to update to v1.2.3',
        })
      )
      expect(appRestart).toHaveBeenCalledOnce()
    } finally {
      window.electron = original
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
        <MemoryRouter>
          <ProjectView inputs={inputs()} session={openProject('Bracket')} />
        </MemoryRouter>
      )
      const marker = screen.getByTestId('native-file-menu')
      expect(createEditorPageMenu).toHaveBeenCalledOnce()
      expect(marker).toHaveAttribute('data-native-file-menu', 'false')

      await act(async () => menu.resolve(undefined))
      expect(marker).toHaveAttribute('data-native-file-menu', 'true')
    } finally {
      window.electron = original
    }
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
      <MemoryRouter>
        <ProjectView inputs={inputs()} session={session} />
      </MemoryRouter>
    )
    const end = within(screen.getByTestId('app-header-end'))
    const controls = within(await end.findByTestId('app-header-undo-redo'))
    expect(end.getByTestId('project-sidebar-toggle')).toBeVisible()
    expect(controls.getByRole('button', { name: 'Reload' })).toBeEnabled()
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

  it('shows the captured project without reading or writing files', () => {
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
      <MemoryRouter>
        <ProjectView inputs={inputs()} session={session} />
      </MemoryRouter>
    )
    expect(
      screen.getByRole('heading', {
        level: 1,
        name: 'Bracket',
      })
    ).toBeInTheDocument()
    expect(screen.getByRole('contentinfo')).toHaveTextContent(
      '/projects/Bracket'
    )
    expect(screen.getByText('View-only')).toBeInTheDocument()
    expect(screen.getByTestId('environment-subdomain-bar')).toBeInTheDocument()
    expect(screen.getByTestId('settings-link')).toHaveAttribute(
      'href',
      '/settings'
    )
    expect(screen.queryByText('Legacy scene control')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Help and resources/ }))
    expect(
      screen.getByRole('link', { name: 'Report a bug' })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('link', {
        name: 'Projects',
      })
    ).toHaveAttribute('href', '/home')
    expect(read).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
    expect(readFile).not.toHaveBeenCalled()
  })
  it('keeps tab commands available without claiming browser shortcuts', async () => {
    vi.spyOn(desktop, 'isDesktop').mockReturnValue(false)
    services.required(routerService).setLocation({
      pathname: '/home',
      search: '',
      hash: '',
      state: null,
      key: 'home',
    })
    await services.replace(menuEntries, [workspaces])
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
  async function installHomeWorkspaces() {
    services.required(settingsService).current.value.app.libraries =
      new Setting<ProjectLibrarySetting[]>({
        defaultValue: [],
        validate: () => true,
      })
    await services.replace(menuEntries, [workspaces, designAreas])
  }
  function Home() {
    const location = useLocation()
    return (
      <>
        <RouterServiceSync router={services.required(routerService)} />
        <HomeWorkspace
          header={<HomeAppHeader registry={services} />}
          welcome="Welcome"
          registry={services}
          location={location}
        >
          Project browser
        </HomeWorkspace>
      </>
    )
  }
  it('returns to a custom Workspace through browser history', async ({
    onTestFinished,
  }) => {
    const key = 'zds.workspaceLibrary'
    const previous = window.localStorage.getItem(key)
    window.localStorage.removeItem(key)
    onTestFinished(() => {
      if (previous === null) window.localStorage.removeItem(key)
      else window.localStorage.setItem(key, previous)
    })
    await services.replace(menuEntries, [workspaces])
    const router = createMemoryRouter(
      [
        {
          path: '/home',
          element: (
            <>
              <Home />
              <Outlet />
            </>
          ),
          children: [
            {
              path: 'settings',
              element: (
                <WorkspaceSettings
                  library={services.required(workspaceTabsService).library}
                />
              ),
            },
          ],
        },
      ],
      { initialEntries: ['/home'] }
    )
    render(<RouterProvider router={router} />)
    fireEvent.click(
      await screen.findByRole('button', { name: 'Workspace options' })
    )
    fireEvent.click(
      await screen.findByRole('menuitem', { name: 'Manage Workspaces' })
    )
    const name = await screen.findByPlaceholderText('Workspace name')
    expect(router.state.location.pathname).toBe('/home/settings')
    expect(router.state.location.hash).toBe('#workspaces')
    fireEvent.change(name, {
      target: { value: 'Reading' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Create Workspace' }))
    expect(
      await screen.findByRole('link', { name: 'Reading' })
    ).toHaveAttribute('aria-current', 'page')
    expect(router.state.location.search).toMatch(/^\?workspace=user\.global\./)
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
    await services.replace(menuEntries, [workspaces, analysis, manufacture])
    const router = createMemoryRouter([{ path: '/home', element: <Home /> }], {
      initialEntries: ['/home?workspace=design'],
    })
    render(<RouterProvider router={router} />)
    const options = await screen.findByRole('button', {
      name: 'Workspace options',
    })
    const active = services.required(workspaceTabsService).library.active.peek()
    if (!active) throw new Error('Missing Design layout')
    act(() => active.set(area('welcome', 'global', 'home.welcome')))
    expect(screen.queryByRole('region', { name: 'Feature Tree' })).toBeNull()
    fireEvent.click(options)
    fireEvent.click(
      await screen.findByRole('menuitem', { name: 'Reset layout' })
    )
    for (const name of [
      'Libraries',
      'Project Files',
      'Feature Tree',
      '3D Viewer',
      'Zookeeper',
      'Welcome',
    ]) {
      expect(screen.getByRole('region', { name })).toBeVisible()
    }
    for (const name of ['Analysis', 'Manufacture']) {
      expect(
        screen.getByRole('button', { name: 'Expand ' + name })
      ).toHaveAttribute('aria-expanded', 'false')
    }
    fireEvent.click(screen.getByRole('button', { name: 'Expand Analysis' }))
    expect(await screen.findByText('What do you want to test?')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Expand Manufacture' }))
    expect(screen.queryByText(/is unavailable/)).toBeNull()
    fireEvent.click(
      await screen.findByRole('button', { name: 'Manufacture your design' })
    )
    expect(router.state.location.search).toBe('?workspace=manufacture')
    router.dispose()
  })
  it('opens old Homebase links in Home with independent Areas', async () => {
    await installHomeWorkspaces()
    await services.replace(menuEntries, [
      workspaces,
      designAreas,
      manufacture,
      recentChatsArea,
    ])
    const router = createMemoryRouter([{ path: '/home', element: <Home /> }], {
      initialEntries: ['/home?workspace=homebase'],
    })
    render(<RouterProvider router={router} />)
    expect(
      await screen.findByRole('combobox', { name: 'Workspace' })
    ).toHaveValue('Home')
    expect(
      await screen.findByRole('textbox', { name: 'Ask Zookeeper' })
    ).toBeEnabled()
    for (const label of [
      'Recent Chats',
      'Zookeeper',
      'Projects',
      'Manufacturing',
      'Interface',
    ]) {
      expect(
        screen.getByRole('button', { name: 'Collapse ' + label })
      ).toBeVisible()
    }
    const composer = within(screen.getByRole('region', { name: 'Zookeeper' }))
    fireEvent.click(composer.getByRole('button', { name: 'Show area types' }))
    expect(await screen.findByRole('option', { name: 'Welcome' })).toBeVisible()
    expect(screen.queryByRole('option', { name: 'Welcome Area' })).toBeNull()
    router.dispose()
  })
  it('switches a single global tab between Home and Interface and restores Home on Back', async () => {
    await installHomeWorkspaces()
    await services.replace(menuEntries, [workspaces, designAreas, manufacture])
    const router = createMemoryRouter([{ path: '/home', element: <Home /> }], {
      initialEntries: ['/home?sort_by=name'],
    })
    render(<RouterProvider router={router} />)
    expect(
      await screen.findByRole('textbox', { name: 'Ask Zookeeper' })
    ).toBeVisible()
    expect(screen.queryByRole('region', { name: 'Welcome' })).toBeNull()
    expect(screen.queryByText('Project browser')).toBeNull()
    const strip = within(
      await screen.findByRole('navigation', { name: 'Workspace tabs' })
    )
    expect(strip.getByRole('combobox', { name: 'Workspace' })).toHaveValue(
      'Home'
    )
    expect(strip.queryByText('Home')).toBeNull()
    fireEvent.click(strip.getByRole('button', { name: 'Show workspaces' }))
    fireEvent.click(await screen.findByRole('option', { name: 'Interface' }))
    expect(
      await screen.findByRole('link', { name: 'Interface' })
    ).toHaveAttribute('aria-current', 'page')
    expect(screen.queryByRole('link', { name: 'Home' })).toBeNull()
    expect(router.state.location.search).toBe('?sort_by=name&workspace=api')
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
    ).toEqual(['Home', 'Design', 'Manufacture', 'Interface', 'Account'])
    router.dispose()
  })
  it('opens Manage Libraries in a new tab and preserves the original Home tab', async () => {
    await installHomeWorkspaces()
    const user = userEvent.setup()
    const router = createMemoryRouter([{ path: '/home', element: <Home /> }], {
      initialEntries: ['/home?sort_by=name'],
    })
    render(<RouterProvider router={router} />)
    await user.click(
      await screen.findByRole('button', { name: 'Filter libraries' })
    )
    await user.click(
      await screen.findByRole('button', { name: 'Manage Libraries...' })
    )
    expect(
      await screen.findByRole('region', { name: 'Libraries' })
    ).toHaveTextContent('Project browser')
    expect(screen.queryByRole('region', { name: 'Welcome' })).toBeNull()
    expect(router.state.location.search).toBe('?workspace=home.library')
    const strip = within(
      screen.getByRole('navigation', { name: 'Workspace tabs' })
    )
    expect(strip.getByRole('link', { name: 'Libraries' })).toHaveAttribute(
      'aria-current',
      'page'
    )
    const home = strip.getByRole('link', { name: 'Home' })
    expect(home).toHaveAttribute('href', '/home?sort_by=name')
    await user.click(home)
    expect(
      await screen.findByRole('button', { name: 'Filter libraries' })
    ).toBeVisible()
    expect(router.state.location.search).toBe('?sort_by=name')
    await act(() => router.navigate(-1))
    expect(strip.getByRole('link', { name: 'Libraries' })).toHaveAttribute(
      'aria-current',
      'page'
    )
    await act(() => router.navigate(-1))
    expect(
      await screen.findByRole('button', { name: 'Filter libraries' })
    ).toBeVisible()
    expect(screen.queryByRole('region', { name: 'Libraries' })).toBeNull()
    router.dispose()
  })
  it('opens old library links in the standalone Libraries view', async () => {
    await installHomeWorkspaces()
    const router = createMemoryRouter(
      [{ path: '/library/:libraryId', element: <Home /> }],
      { initialEntries: ['/library/personal?workspace=home'] }
    )
    render(<RouterProvider router={router} />)
    expect(
      await screen.findByRole('region', { name: 'Libraries' })
    ).toHaveTextContent('Project browser')
    expect(screen.queryByRole('region', { name: 'Welcome' })).toBeNull()
    router.dispose()
  })
  it('slides when opening, switching and closing the active tab in strip order', async ({
    onTestFinished,
  }) => {
    await installHomeWorkspaces()
    const router = createMemoryRouter([{ path: '/home', element: <Home /> }], {
      initialEntries: ['/home'],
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
          finished: updateCallbackDone,
          skipTransition,
        }
      },
    })
    render(<RouterProvider router={router} />)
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
    await select(0)
    await select(1)
    await select(1)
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
    await installHomeWorkspaces()
    const router = createMemoryRouter([{ path: '/home', element: <Home /> }], {
      initialEntries: ['/home'],
    })
    render(<RouterProvider router={router} />)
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
      if (!command?.onSubmit) throw new Error('Missing command for ' + chord)
      await act(async () => {
        await command.onSubmit?.({})
      })
    }
    await shortcut('mod+t')
    expect(homes()).toHaveLength(2)
    expect(homes()[1]).toHaveAttribute('aria-current', 'page')
    await act(() => router.navigate(-1))
    expect(homes()[0]).toHaveAttribute('aria-current', 'page')
    await act(() => router.navigate(1))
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
  it('switches between Design and Interface in the same KCL tab and keeps the project browser in Design', async () => {
    await services.replace(menuEntries, [workspaces])
    const session = openProject('Bracket', [
      { name: 'main.kcl', path: '/projects/Bracket/main.kcl', children: null },
    ])
    const editors = services.required(editorsService)
    const editor = requireSuccess(
      editors.openEditor('/projects/Bracket/main.kcl', 'width = 4')
    )
    const router = createMemoryRouter(
      [
        {
          path: '/local/:path',
          element: (
            <>
              <RouterServiceSync router={services.required(routerService)} />
              <ProjectView inputs={inputs()} session={session} />
            </>
          ),
        },
      ],
      { initialEntries: ['/local/%2Fprojects%2FBracket?file=main.kcl'] }
    )
    render(<RouterProvider router={router} />)
    const header = within(screen.getByTestId('app-header-end'))
    const strip = within(
      await screen.findByRole('navigation', { name: 'Workspace tabs' })
    )
    expect(await strip.findByDisplayValue('Design')).toBeVisible()
    expect(strip.getByRole('link', { name: 'main.kcl' })).toHaveAttribute(
      'aria-current',
      'page'
    )
    expect(header.queryByRole('combobox', { name: 'Workspace' })).toBeNull()
    expect(
      await within(
        screen.getByRole('region', { name: 'Libraries' })
      ).findByText('Docked project browser')
    ).toBeVisible()
    expect(screen.getByRole('region', { name: 'Project Files' })).toBeVisible()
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
    fireEvent.click(strip.getByRole('button', { name: 'Show workspaces' }))
    const option = await screen.findByRole('option', { name: 'Interface' })
    expect(screen.queryByRole('option', { name: 'Code' })).toBeNull()
    fireEvent.click(option)
    expect(await strip.findByPlaceholderText('Interface')).toBeVisible()
    expect(
      await screen.findByRole('region', { name: 'API reference' })
    ).toBeVisible()
    expect(router.state.location.search).toContain('file=main.kcl')
    expect(tabs.activeId.peek()).toBe(tabId)
    fireEvent.click(strip.getByRole('button', { name: 'Show workspaces' }))
    fireEvent.click(await screen.findByRole('option', { name: 'Design' }))
    expect(await strip.findByPlaceholderText('Design')).toBeVisible()
    expect(screen.getByRole('region', { name: 'Project Files' })).toBeVisible()
    expect(tabs.activeId.peek()).toBe(tabId)
    expect(editors.editors.peek()).toContain(editor)
    expect(editor.contents.peek()).toBe('width = 6')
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
    await services.replace(menuEntries, [
      workspaces,
      provide(
        modelingViewContextsService,
        signal(new Map([[group, view.context]]))
      ),
    ])
    const router = createMemoryRouter(
      [
        {
          element: (
            <>
              <RouterServiceSync router={services.required(routerService)} />
              <Outlet />
            </>
          ),
          children: [
            {
              path: '/local/:path',
              element: <ProjectView inputs={inputs()} session={session} />,
            },
            { path: '/home', element: <p>New project</p> },
          ],
        },
      ],
      {
        initialEntries: ['/local/%2Fprojects%2FBracket?workspace=home.preview'],
      }
    )
    onTestFinished(() => router.dispose())
    render(<RouterProvider router={router} />)
    const header = within(screen.getByTestId('app-header-end'))
    const strip = within(
      await screen.findByRole('navigation', { name: 'Workspace tabs' })
    )
    expect(await strip.findByDisplayValue('Home')).toBeVisible()
    expect(header.queryByTestId('app-header-undo-redo')).toBeNull()
    expect(header.queryByTestId('project-sidebar-toggle')).toBeNull()
    expect(view.preview.value).toBe(true)
    await act(async () => {
      await view.resource.selection.pick({ clientX: 1, clientY: 0 })
    })
    expect(view.context.selection.items.value).toHaveLength(1)
    await act(async () => {
      await router.navigate('/home')
    })
    expect(screen.getByText('New project')).toBeVisible()
    expect(view.preview.value).toBe(false)
    await act(async () => {
      await router.navigate(-1)
    })
    expect(view.preview.value).toBe(true)
    expect(view.context.selection.items.value).toEqual([])
    await act(async () => {
      await router.navigate('/local/%2Fprojects%2FBracket?workspace=modeling')
    })
    expect(await screen.findByTestId('app-header-undo-redo')).toBeVisible()
    expect(screen.getByTestId('project-sidebar-toggle')).toBeVisible()
    expect(view.preview.value).toBe(false)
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
    const router = createMemoryRouter(
      [
        {
          element: (
            <>
              <RouterServiceSync router={services.required(routerService)} />
              <Outlet />
            </>
          ),
          children: createProjectShellRoutes({
            inputs: inputs(),
            local: () => opening,
            project: () => opening,
          }),
        },
      ],
      {
        initialEntries: [
          '/local/%2Fprojects%2FBracket?workspace=shared.project.review',
        ],
      }
    )
    render(<RouterProvider router={router} />)
    expect(await screen.findByDisplayValue('Team review')).toBeVisible()
    expect(screen.getByRole('region', { name: 'Empty Area' })).toBeVisible()
    expect(router.state.location.search).toBe(
      '?workspace=shared.project.review'
    )
    expect(services.required(editorsService).editors.peek()).toHaveLength(0)
    router.dispose()
  })
  it.each([
    'rebind',
    'replace save provider',
    'finish normally',
    'switch project',
  ])(
    'checks the tab target after an asynchronous save (%s)',
    async (change) => {
      const pending = Promise.withResolvers<undefined>()
      const state = signal({ dirty: true, saving: false })
      const save = vi.fn(() => pending.promise)
      const provider = {
        state: () => state,
        save,
        lastFocusedEditor: signal(undefined),
        adopt: () => undefined,
      }
      const saving = slot([provide(editorSaveService, provider)])
      await services.replace(menuEntries, [workspaces, saving])
      const navigate = vi.fn()
      services.required(routerService).setNavigate(navigate)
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
            scope: 'file',
            file: {
              project: { kind: 'local', path: '/projects/Bracket' },
              path,
            },
          },
          opening,
          projects.retain,
          undefined,
          id
        )
      }
      visit('main.kcl')
      const id = tabs.activeId.peek()
      const closing =
        change === 'switch project'
          ? tabs.openProject(
              { remoteProjectId: 'plate' },
              'manufacture-project'
            )
          : tabs.closeTab()
      expect(save).toHaveBeenCalledWith(editor)
      expect(navigate).not.toHaveBeenCalled()
      if (change === 'switch project') tabs.visitHome('/home')
      if (change === 'rebind') visit('other.kcl', id)
      if (change === 'replace save provider')
        await services.replace(saving, [
          provide(editorSaveService, { ...provider }),
        ])
      state.value = { dirty: false, saving: false }
      pending.resolve(undefined)
      await closing
      expect(navigate).toHaveBeenCalledTimes(
        change === 'finish normally' ? 1 : 0
      )
      expect(tabs.items.peek().some((tab) => tab.id === id)).toBe(
        change !== 'finish normally'
      )
    }
  )
  it.each([
    ['api', 'interface-project'],
    ['interface-file', 'interface-project'],
    ['design', 'design'],
    ['user.project.review', 'user.project.review'],
    ['account', undefined],
    ['home.preview', undefined],
  ])('opens projects in the right tab from %s', async (source, destination) => {
    await services.replace(menuEntries, [workspaces])
    const navigate = vi.fn()
    services.required(routerService).setNavigate(navigate)
    const tabs = services.required(workspaceTabsService)
    tabs.visitHome('/home')
    const definition = presets.find(
      ({ workspace }) => workspace.id === source
    )?.workspace
    tabs.library.active.value = createArrangement(
      definition ?? {
        id: source,
        label: 'Review',
        defaultScope: 'project',
        defaultVersion: 1,
        layout: area('tree', 'project', 'files'),
      }
    )
    await tabs.openProject({ remoteProjectId: 'plate' })
    expect(navigate).toHaveBeenCalledWith(
      '/project/plate?workspace=' + (destination ?? 'design'),
      {
        state: destination
          ? { workspaceTabId: 'home', replaceProject: true }
          : newWorkspaceTabHistory,
      }
    )
  })
  it('opens Design from Home and reuses the same tab across different projects', async () => {
    await services.replace(menuEntries, [workspaces])
    const tabs = services.required(workspaceTabsService)
    const projects = services.required(projectSessionService)
    const bracket = createSession('Bracket', [
      { name: 'main.kcl', path: '/projects/Bracket/main.kcl', children: null },
    ])
    const plate = createSession('Plate')
    const loader = ({ request }: { request: Request }) => {
      const project = new URL(request.url).pathname.endsWith('Bracket')
        ? bracket
        : plate
      return projects.openProject(project.project.peek(), { reuse: true })
    }
    const router = createMemoryRouter(
      [
        {
          element: (
            <>
              <RouterServiceSync router={services.required(routerService)} />
              <Outlet />
            </>
          ),
          children: [
            ...createProjectShellRoutes({
              inputs: inputs(),
              local: loader,
              project: loader,
            }),
            { path: '/home', element: <p>Home</p> },
          ],
        },
      ],
      { initialEntries: ['/home'] }
    )
    render(<RouterProvider router={router} />)
    tabs.visitHome('/home')
    const open = (name: string) =>
      act(async () => {
        await tabs.openProject({ localProjectPath: '/projects/' + name })
      })
    await open('Bracket')
    await waitFor(() =>
      expect(tabs.library.active.peek()?.definition.id).toBe('modeling')
    )
    const id = tabs.activeId.peek()
    expect(tabs.items.peek()).toHaveLength(2)
    await open('Plate')
    await waitFor(() =>
      expect(tabs.library.active.peek()?.definition.id).toBe('project')
    )
    expect(tabs.activeId.peek()).toBe(id)
    expect(tabs.items.peek()).toMatchObject([
      { scope: 'global' },
      {
        scope: 'project',
        href: '/local/%2Fprojects%2FPlate?workspace=project',
      },
    ])
    router.dispose()
  })
  it('retains the project and its working buffer through Home and Back', async () => {
    await services.replace(menuEntries, [workspaces])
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
    const router = createMemoryRouter(
      [
        {
          element: (
            <>
              <RouterServiceSync router={services.required(routerService)} />
              <Outlet />
            </>
          ),
          children: [
            ...createProjectShellRoutes({
              inputs: inputs(),
              local: loader,
              project: loader,
            }),
            {
              path: '/home',
              loader: () => {
                projects.suspend()
                return null
              },
              element: <p>Home</p>,
            },
          ],
        },
      ],
      { initialEntries: ['/local/%2Fprojects%2FBracket?file=notes.md'] }
    )
    render(<RouterProvider router={router} />)
    await screen.findByRole('link', { name: 'notes.md' })
    const original = editors.editors.peek()[0]
    expect(router.state.location.search).toContain('workspace=code')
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
    const url = router.state.location.pathname + router.state.location.search
    await act(async () => {
      await router.navigate(url, { state: newWorkspaceTabHistory })
    })
    const second = tabs.activeId.peek() ?? ''
    expect(second).not.toBe(first)
    expect(tabs.presentation(second, original.id)?.editor).toBe(original)
    expect(tabs.presentation(second, original.id)).not.toBe(
      tabs.presentation(first, original.id)
    )
    await act(async () => {
      await router.navigate('/local/%2Fprojects%2FBracket?workspace=project', {
        state: workspaceTabHistory(second),
      })
    })
    expect(tabs.activeId.peek()).toBe(second)
    expect(tabs.items.peek().map((item) => item.scope)).toEqual([
      'global',
      'file',
      'project',
    ])
    router.dispose()
  })
  it('keeps the header visible while Home navigation closes a cloud session', async () => {
    const projects = services.required(projectSessionService)
    const project = createSession('Cloud project').project.value
    projects.openProject({
      ...project,
      storage: { type: 'cloud', projectId: 'cloud-id' },
    })
    let finishHome!: () => void
    const homeReady = new Promise<void>((resolve) => {
      finishHome = resolve
    })
    const router = createMemoryRouter(
      [
        { path: '/project/:id', element: <ProjectRoute inputs={inputs()} /> },
        {
          path: '/home',
          loader: () => {
            projects.closeProject()
            return homeReady
          },
          element: <h1>Project library</h1>,
        },
      ],
      { initialEntries: ['/project/cloud-id'] }
    )
    render(<RouterProvider router={router} />)
    expect(screen.getByTestId('app-header')).toHaveClass('bg-2')
    await act(async () => {
      fireEvent.click(screen.getByRole('link', { name: 'Projects' }))
    })
    expect(projects.currentSession.value).toBeUndefined()
    expect(router.state.navigation.state).toBe('loading')
    expect(screen.getByTestId('app-header')).toBeVisible()
    expect(screen.getByTestId('app-header')).toHaveClass('bg-2')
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
  it('shows the workspace and follows the project session selection', () => {
    openProject('First')
    render(
      <MemoryRouter>
        <ProjectRoute inputs={inputs()} />
      </MemoryRouter>
    )
    expect(
      screen.getByRole('heading', {
        level: 1,
        name: 'First',
      })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('main', {
        name: 'Editor views',
      })
    ).toBeInTheDocument()
    act(() => {
      openProject('Second')
    })
    expect(
      screen.getByRole('heading', {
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
  it('keeps the project menu label stable when switching between nested and root files', async () => {
    const project = createSession('Bracket').project.value
    const session = services.required(projectSessionService).openProject({
      ...project,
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
      <MemoryRouter>
        <ProjectView inputs={inputs()} session={session} />
      </MemoryRouter>
    )
    const header = screen.getByTestId('project-sidebar-toggle')
    expect(header).toHaveAccessibleName('Bracket')

    act(() => editors.revealArea(root.id))
    expect(header).toHaveAccessibleName('Bracket')
    act(() => editors.revealArea(nested.id))
    expect(header).toHaveAccessibleName('Bracket')
  })

  it('offers matching File, Project and Global types in order when replacing a Project Area', async () => {
    const user = userEvent.setup()
    const opening = openProject('Bracket')
    const editors = services.required(editorsService)
    const editor = requireSuccess(
      editors.openEditor('/projects/Bracket/main.kcl', 'one')
    )
    const active = requireSuccess(editors.createAreaGroup(editor))
    function Example() {
      const [layout, update] = useState<Layout>(
        area('side', 'project', 'files')
      )
      return (
        <WorkspaceHost
          context={{
            scope: 'file',
            opening,
            editors,
            active,
            Files: () => null,
          }}
          layout={layout}
          update={update}
          areas={[
            {
              scope: 'global',
              id: 'welcome',
              label: 'Welcome',
              icon: 'person',
              Component: () => <>Getting started</>,
            },
            {
              scope: 'project',
              id: 'files',
              label: 'Project Files',
              icon: 'folder',
              Component: ({ opening }) => (
                <>{opening.project.value.metadata.title}</>
              ),
            },
            ...editors.areaState(active).value.available,
          ]}
        />
      )
    }
    render(<Example />)
    const open = () =>
      user.click(screen.getByRole('button', { name: 'Show area types' }))
    await open()
    expect(
      screen.getAllByRole('option').map((option) => option.textContent)
    ).toEqual(['Code', 'Project Files', 'Welcome'])
    await user.click(screen.getByRole('option', { name: 'Welcome' }))
    expect(screen.getByText('Getting started')).toBeVisible()
    await open()
    await user.click(screen.getByRole('option', { name: 'Code' }))
    expect(screen.getByRole('region', { name: 'Code' })).toContainElement(
      codeSurface(editors, editor).dom
    )
    await open()
    await user.click(screen.getByRole('option', { name: 'Project Files' }))
    expect(screen.getByText('Bracket')).toBeVisible()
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
        <MemoryRouter>
          <ProjectView inputs={inputs()} session={session} />
        </MemoryRouter>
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
      <MemoryRouter>
        <ProjectView inputs={inputs()} session={session} />
      </MemoryRouter>
    )
    expect(
      screen.getByRole('button', { name: 'Collapse Project Files' })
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
      <MemoryRouter>
        <ProjectView inputs={inputs()} session={session} />
      </MemoryRouter>
    )
    expect(screen.getByRole('main', { name: 'Editor views' })).toContainElement(
      codeSurface(services.required(editorsService), editor).dom
    )
  })
})
