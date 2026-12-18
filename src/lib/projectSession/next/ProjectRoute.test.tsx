import { MAX_EDITOR_TEXT_FILE_BYTES } from '@src/lib/constants'
import { provideWasmPromise } from '@src/registry/contracts/wasm'
import { projectStorageProvidersFacet } from '@src/lib/projectSession/storage'
import projectExplorer from '@src/lib/projectExplorer/registry'
import {
  defaultLayoutConfig,
  DefaultLayoutPaneID,
} from '@src/lib/layout/configs/default'
import {
  createLayoutWithMetadata,
  togglePaneLayoutNode,
} from '@src/lib/layout/utils'
import {
  mkdir,
  mkdtemp,
  readFile as readDisk,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { FILE_EXPLORER_DRAG_TYPE } from '@src/components/Explorer/utils'
import type { LayoutsWithMetadata } from '@src/lib/layout/types'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { settingsService } from '@src/registry/contracts/settings'
import {
  commandSystemService,
  type CommandSystemService,
} from '@src/registry/contracts/commands'
import { Themes } from '@src/lib/theme'
import { createTestSettings } from '@src/lib/kcl/testFixtures'
import { CodeMirrorView } from '@src/lib/editors/CodeMirrorView'
import { createProjectPaneFiles } from '@src/lib/projectSession/next/ProjectFilesPane'
import type {
  ProjectStorage,
  ProjectWriteAvailability,
} from '@src/lib/projectSession/storage'
import { layoutPaneToolbarsFacet } from '@src/registry/contracts/layout'
import { ZOOKEEPER_PROJECT_DRAWER } from '@src/lib/zookeeper/registry/contract'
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
import { statusBarGlobalItemsFacet } from '@src/lib/statusBar/registry/contract'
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
import editorsExtension from '@src/lib/editors/registry'
import markdownExtension from '@src/lib/markdown/registry'
import {
  editorsService,
  workspaceAreasFacet,
} from '@src/lib/editors/registry/contract'
import { defineEditorArea } from '@src/lib/editors/areas'
import {
  VariablesEditorView,
  type VariablesState,
} from '@src/lib/kcl/variables/VariablesEditorView'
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
import { projectHistoryService } from '@src/lib/projectSession/next/history'
import { createEditorSave } from '@src/lib/save/save'
import { saveExtension } from '@src/lib/save/registry'
import {
  editorOnSaveFacet,
  editorSaveService,
} from '@src/lib/save/registry/contract'
import { ProjectRoute } from '@src/lib/projectSession/next/ProjectRoute'
import { getProjectContents } from '@src/lib/projectSession/next/utils'
import { ProjectView } from '@src/lib/projectSession/next/ProjectView'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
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
vi.mock('@src/hooks/useQueryParamEffects', () => ({
  useQueryParamEffects: () => {},
}))
vi.mock('@src/components/CommandBar/CommandBar', () => ({
  CommandBar: () => null,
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
  let operations: typeof testFileOperations
  let fileInputs: ReturnType<typeof slot>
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
    fileInputs = slot([])
    menuEntries = slot([])
    await services.configure([
      contribute(layoutPaneToolbarsFacet, () => ({
        id: ZOOKEEPER_PROJECT_DRAWER,
        Component: ({ children }) => (
          <div aria-label="Conversation drawer" role="toolbar">
            {children}
          </div>
        ),
      })),
      menuEntries,
      fileInputs,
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
  it('opens Code on repeated native menu requests and ignores a replaced opening', () => {
    persistLayouts()
    const original = window.electron
    const listeners = new Set<
      (data: { menuLabel: 'View.Panes.KCL code' }) => void
    >()
    const openCode = () =>
      act(() => {
        for (const listener of listeners)
          listener({ menuLabel: 'View.Panes.KCL code' })
      })
    window.electron = {
      os: { isMac: true },
      menuOn: (
        listener: (data: { menuLabel: 'View.Panes.KCL code' }) => void
      ) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    } as unknown as Window['electron']
    try {
      const session = openProject('Bracket')
      render(
        <MemoryRouter>
          <ProjectView inputs={inputs()} session={session} />
        </MemoryRouter>
      )
      const code = screen.getByRole('switch', { name: 'Code Editor' })
      if (code.getAttribute('aria-checked') === 'true') fireEvent.click(code)
      expect(code).not.toBeChecked()
      openCode()
      expect(code).toBeChecked()
      openCode()
      expect(code).toBeChecked()
      fireEvent.click(code)
      act(() => {
        openProject('Other')
      })
      openCode()
      expect(code).not.toBeChecked()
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
      <MemoryRouter>
        <ProjectView inputs={inputs()} session={session} />
      </MemoryRouter>
    )
    const controls = within(await screen.findByTestId('app-header-undo-redo'))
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

  function persistLayouts() {
    const settings = services.required(settingsService)
    // The test settings actor has no persistence backend. Apply layout writes in memory.
    vi.spyOn(settings.actor, 'send').mockImplementation((event) => {
      if (event.type === 'set.layout.configs')
        settings.current.peek().layout.configs.user = event.data
          .value as LayoutsWithMetadata
    })
    return settings.current.peek().layout
  }

  it('keeps Copy and Close in one Variables header', async () => {
    const state = signal<VariablesState>({ type: 'loading' })
    await services.replace(menuEntries, [
      contribute(workspaceAreasFacet, () =>
        defineEditorArea({
          id: 'kcl.variables',
          label: 'Variables',
          matches: '*',
          priority: -110,
          Component: () => (
            <VariablesEditorView state={state} readTheme={() => Themes.Light} />
          ),
        })
      ),
    ])
    const session = openProject('Bracket')
    persistLayouts()
    const editors = services.required(editorsService)
    const editor = requireSuccess(
      editors.openEditor('/projects/Bracket/main.kcl', '')
    )
    editors.revealArea(requireSuccess(editors.createAreaGroup(editor)).id)
    render(
      <MemoryRouter>
        <ProjectView inputs={inputs()} session={session} />
      </MemoryRouter>
    )
    const toggle = screen.getByRole('switch', { name: 'Variables' })
    fireEvent.click(toggle)
    const pane = within(
      await screen.findByRole('region', { name: 'Variables' })
    )
    await pane.findByText('Evaluating variables...')
    expect(pane.getAllByText('Variables')).toHaveLength(1)
    act(() => {
      state.value = { type: 'ready', variables: {}, wasm: {} as ModuleType }
    })
    expect(pane.getAllByText('Variables')).toHaveLength(1)
    expect(
      pane.getByRole('button', { name: 'Copy variables to clipboard' })
    ).toBeVisible()
    fireEvent.click(pane.getByRole('button', { name: 'Close' }))
    expect(toggle).not.toBeChecked()
  })

  it('restores saved panes and honors Single on load and after a preference change', async () => {
    const session = openProject('Bracket')
    const preferences = persistLayouts()
    const saved = togglePaneLayoutNode({
      rootLayout: structuredClone(defaultLayoutConfig),
      targetNodeId: DefaultLayoutPaneID.Files,
      shouldExpand: true,
      paneOpenBehavior: 'multiple',
    })
    preferences.configs.user = {
      'project-shell-default': createLayoutWithMetadata(saved),
    }
    preferences.paneOpenBehavior.user = 'single'
    const shell = inputs()
    const mount = () =>
      render(
        <MemoryRouter>
          <ProjectView inputs={shell} session={session} />
        </MemoryRouter>
      )
    const first = mount()
    const files = () => screen.getByRole('switch', { name: 'Project Files' })
    const tree = () => screen.getByRole('switch', { name: 'Feature Tree' })
    expect(tree()).toBeChecked()
    expect(files()).not.toBeChecked()
    act(() => {
      preferences.paneOpenBehavior.user = 'multiple'
    })
    expect(files()).toBeChecked()
    act(() => {
      preferences.paneOpenBehavior.user = 'single'
    })
    await act(async () => fireEvent.click(files()))
    expect(tree()).not.toBeChecked()
    expect(files()).toBeChecked()
    first.unmount()
    mount()
    expect(tree()).not.toBeChecked()
    expect(files()).toBeChecked()
  })

  it('keeps Code closed after the project remounts until another reveal', async () => {
    const session = openProject('Bracket')
    persistLayouts()
    const editors = services.required(editorsService)
    const editor = requireSuccess(
      editors.openEditor('/projects/Bracket/a.txt', 'draft')
    )
    const view = requireSuccess(editors.createAreaGroup(editor))
    const shell = inputs()
    const mount = () =>
      render(
        <MemoryRouter>
          <ProjectView inputs={shell} session={session} />
        </MemoryRouter>
      )
    const first = mount()
    const code = () => screen.getByRole('switch', { name: 'Code Editor' })
    act(() => editors.revealArea(view.id, 'editors.code'))
    expect(code()).toBeChecked()
    await act(async () => fireEvent.click(code()))
    first.unmount()
    mount()
    expect(code()).not.toBeChecked()
    act(() => editors.revealArea(view.id, 'editors.code'))
    expect(code()).toBeChecked()
    expect(view.editor).toBe(editor)
  })
  const starterKcl = '@settings(kclVersion = 3.0)\n'

  it('offers the large-file preview without replacing the current document', async () => {
    const session = openProject('Bracket', [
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
    await renderFilesPane(session)
    const codeMenu = { name: 'Code Editor menu' }
    expect(await screen.findByRole('button', codeMenu)).toBeVisible()
    readFile.mockResolvedValueOnce(
      new Uint8Array(MAX_EDITOR_TEXT_FILE_BYTES + 1)
    )
    fireEvent.click(await screen.findByRole('treeitem', { name: 'large.txt' }))
    const approve = await screen.findByRole('button', { name: 'Open anyway' })
    expect(
      screen.getByText('This file is too large to open automatically.')
    ).toBeVisible()
    expect(screen.queryByRole('button', codeMenu)).toBeNull()
    expect(editor.contents.peek()).toBe('draft')
    fireEvent.click(approve)
    await vi.waitFor(() =>
      expect(
        editors.editors
          .peek()
          .some((e) => e.src.peek() === '/projects/Bracket/large.txt')
      ).toBe(true)
    )
    expect(screen.queryByRole('button', { name: 'Open anyway' })).toBeNull()
    expect(await screen.findByRole('button', codeMenu)).toBeVisible()
  })

  async function renderFilesPane(
    session: OpenProjectSession,
    storage?: ProjectStorage
  ) {
    await services.replace(fileInputs, [
      provideWasmPromise(() =>
        Promise.resolve({
          change_kcl_version: () => starterKcl,
        } as unknown as ModuleType)
      ),
      ...(storage
        ? [contribute(projectStorageProvidersFacet, () => () => storage)]
        : []),
    ])
    const shell = inputs()
    persistLayouts()
    await act(async () => {
      render(
        <MemoryRouter>
          <ProjectView inputs={shell} session={session} />
        </MemoryRouter>
      )
    })
    const rail = screen.getByRole('switch', { name: 'Project Files' })
    if (rail.getAttribute('aria-checked') === 'false')
      await act(async () => fireEvent.click(rail))
  }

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

      await renderFilesPane(session)
      const pane = within(
        await screen.findByRole('region', { name: 'Project Files' })
      )
      fireEvent.click(
        await pane.findByRole('button', { name: 'Project Files menu' })
      )
      fireEvent.click(await screen.findByRole('menuitem', { name: button }))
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

        fireEvent.click(
          await pane.findByRole('button', { name: 'Project Files menu' })
        )
        fireEvent.click(
          await screen.findByRole('menuitem', { name: 'New file' })
        )
        const field = await pane.findByRole('textbox')
        fireEvent.change(field, { target: { value: 'widget' } })
        fireEvent.keyUp(field, { key: 'Enter' })

        const createdPath = join(root, createdName)
        await vi.waitFor(async () => {
          expect(await readDisk(createdPath, 'utf8')).toBe(starterKcl)
        })
        await vi.waitFor(() =>
          expect(
            screen.getByRole('treeitem', { name: createdName })
          ).toBeVisible()
        )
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

  it('closes Project Files from its header and reopens it from the same rail', async () => {
    await renderFilesPane(openProject('Bracket'))
    const rail = screen.getByRole('switch', { name: 'Project Files' })
    const pane = await screen.findByRole(
      'region',
      { name: 'Project Files' },
      { timeout: 5000 }
    )
    expect(rail).toBeChecked()
    fireEvent.click(within(pane).getByRole('button', { name: /close/i }))
    expect(pane).not.toBeInTheDocument()
    expect(rail).not.toBeChecked()
    await act(async () => fireEvent.click(rail))
    expect(
      await screen.findByRole('region', { name: 'Project Files' })
    ).toBeVisible()
    expect(rail).toBeChecked()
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

    fireEvent.click(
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
      await pane.rename(join(root, 'parts'), join(root, 'components'))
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

    fireEvent.click(
      await pane.findByRole('button', { name: 'Project Files menu' })
    )
    expect(
      await screen.findByRole('menuitem', { name: 'New file' })
    ).toBeDisabled()
    expect(screen.getByRole('menuitem', { name: 'New folder' })).toBeDisabled()
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })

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
    expect(screen.getByRole('contentinfo')).not.toHaveTextContent(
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
    expect(screen.getByTestId('app-header')).toHaveClass(
      'bg-chalkboard-10',
      'dark:bg-chalkboard-90'
    )
    await act(async () => {
      fireEvent.click(screen.getByRole('link', { name: 'Projects' }))
    })
    expect(projects.currentSession.value).toBeUndefined()
    expect(router.state.navigation.state).toBe('loading')
    expect(screen.getByTestId('app-header')).toBeVisible()
    expect(screen.getByTestId('app-header')).toHaveClass(
      'bg-chalkboard-10',
      'dark:bg-chalkboard-90'
    )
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
  it('renders the contributed conversation drawer in the project sidebar', () => {
    const session = services
      .required(projectSessionService)
      .openProject(createSession('Bracket').project.value)
    render(
      <MemoryRouter>
        <ProjectView inputs={inputs()} session={session} />
      </MemoryRouter>
    )
    expect(
      screen.getByRole('toolbar', { name: 'Conversation drawer' })
    ).toBeVisible()
  })

  it('follows the active file in the project header', async () => {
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
    expect(header).toHaveTextContent('Bracket /../ side.kcl')

    act(() => editors.revealArea(root.id))
    expect(header).toHaveTextContent('Bracket / main.kcl')
    act(() => editors.revealArea(nested.id))
    expect(header).toHaveTextContent('Bracket /../ side.kcl')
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
      screen.getByRole('switch', { name: /project files/i })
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
