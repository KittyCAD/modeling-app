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
import '@src/lib/projectSession/next/testFeature'
import { codeSurface, requireSuccess } from '@src/lib/editors/testViews'
import appHeaderExtension from '@src/registry/extensions/appHeader'
import appLogoExtension from '@src/registry/extensions/appLogo'
import {
  autoUpdateDownloadProgressSignal,
  autoUpdateReadySignal,
} from '@src/lib/autoUpdate'
import * as desktop from '@src/lib/isDesktop'
import { signal } from '@preact/signals-core'
import { factory, Registry, provide, contribute } from 'plankton'
import { OPEN_EDITOR_COMMAND } from '@src/lib/editors/commands'
import editorsExtension from '@src/lib/editors/registry'
import markdownExtension from '@src/lib/markdown/registry'
import { editorsService } from '@src/lib/editors/registry/contract'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { commandsFacet } from '@src/registry/contracts/commands'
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
  within,
} from '@testing-library/react'
import {
  createMemoryRouter,
  MemoryRouter,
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
    auth: { useUser: () => undefined },
  }),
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
  let services: Registry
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
    await services.configure([
      editorsExtension,
      appHeaderExtension,
      appLogoExtension,
      settingsStatusBarItem,
      contribute(statusBarGlobalItemsFacet, () => ({
        id: 'legacy-scene',
        element: 'text' as const,
        label: 'Legacy scene control',
        scopes: ['file'],
      })),
      markdownExtension,
      provide(routerService, createRouterRegistryService()),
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
    'keeps the project, editor, and history when account settings opens in %s',
    async (path) => {
      const initial = new URL(path, 'https://app.zoo.dev')
      const projects = services.required(projectSessionService)
      const loader = vi.fn(() =>
        projects.openProject(createSession('Bracket').project.value)
      )
      const router = createMemoryRouter(
        [
          ...createProjectShellRoutes({ project: loader, local: loader }),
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
      await screen.findByRole('button', { name: 'User menu' })
      const opening = projects.currentSession.value
      const editors = services.required(editorsService)
      const editor = requireSuccess(editors.openEditor(undefined, 'original'))
      editor.dispatch({ changes: { from: 0, to: 8, insert: 'unsaved' } })
      const view = codeSurface(editors, editor)
      const destroy = vi.spyOn(view, 'destroy')
      try {
        for (const item of ['User settings', 'Keyboard shortcuts']) {
          fireEvent.click(screen.getByRole('button', { name: 'User menu' }))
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
          <ProjectView
            settingsBasePath={path}
            session={createSession('Bracket')}
          />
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
  it('omits hidden contributions before deciding which menu groups need separators', () => {
    const visible = signal(false)
    const items = signal<ProjectMenuItem[]>([
      ...services.get(projectMenuItemsFacet),
      {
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
      },
    ])
    registry.observe.mockImplementation((facet) =>
      Object.is(facet, projectMenuItemsFacet) ? items : services.observe(facet)
    )
    render(
      <MemoryRouter>
        <ProjectView
          settingsBasePath="/project/fixture"
          session={createSession('Bracket')}
        />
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
  it('opens the project and account menus without a legacy modeling context', () => {
    render(
      <MemoryRouter>
        <ProjectView
          settingsBasePath="/project/fixture"
          session={createSession('Bracket')}
        />
      </MemoryRouter>
    )
    fireEvent.click(screen.getByRole('button', { name: 'Bracket' }))
    const menu = within(screen.getByTestId('project-sidebar-menu'))
    expect(menu.getAllByRole('separator')).toHaveLength(2)
    expect(menu.getByRole('link', { name: 'Go to Home' })).toHaveAttribute(
      'href',
      '/home'
    )
    fireEvent.click(menu.getByRole('button', { name: 'Open editor' }))
    expect(commands.send).toHaveBeenCalledWith({
      type: 'Find and select command',
      data: {
        name: OPEN_EDITOR_COMMAND.name,
        groupId: OPEN_EDITOR_COMMAND.groupId,
      },
    })
    expect(screen.queryByTestId('project-sidebar-menu')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'User menu' }))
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
        createProjectShellRoutes({ project: loader, local: loader }),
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
          <ProjectView
            settingsBasePath="/project/fixture"
            session={createSession('Bracket')}
          />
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
  it('installs editor-owned native history when the new project shell opens', async () => {
    const original = window.electron
    const createEditorPageMenu = vi.fn(async () => {})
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
          <ProjectView
            settingsBasePath="/project/fixture"
            session={createSession('Bracket')}
          />
        </MemoryRouter>
      )
      await vi.waitFor(() =>
        expect(createEditorPageMenu).toHaveBeenCalledOnce()
      )
    } finally {
      window.electron = original
    }
  })
  it('shows the captured project without reading or writing files', () => {
    const session = createSession('Bracket', [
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
    render(
      <MemoryRouter>
        <ProjectView settingsBasePath="/project/fixture" session={session} />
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
    expect(screen.getByText('Read-only')).toBeInTheDocument()
    expect(screen.getByTestId('environment-subdomain-bar')).toBeInTheDocument()
    expect(screen.getByTestId('settings-link')).toHaveAttribute(
      'href',
      '/settings'
    )
    expect(screen.queryByText('Legacy scene control')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Internet/ }))
    expect(screen.getByText(/The browser reports/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Help and resources/ }))
    expect(
      screen.getByRole('link', { name: 'Report a bug' })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('link', {
        name: 'Projects',
      })
    ).toHaveAttribute('href', '/home')
    expect(session.files.read).not.toHaveBeenCalled()
    expect(session.files.write).not.toHaveBeenCalled()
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
        { path: '/project/:id', element: <ProjectRoute /> },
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
    await act(async () => {
      fireEvent.click(screen.getByRole('link', { name: 'Projects' }))
    })
    expect(projects.currentSession.value).toBeUndefined()
    expect(router.state.navigation.state).toBe('loading')
    expect(screen.getByTestId('app-header')).toBeVisible()
    expect(screen.getByRole('status')).toHaveTextContent(
      'Loading Design Studio...'
    )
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
    const first = createSession('First')
    const second = createSession('Second')
    const currentSession = signal<OpenProjectSession | undefined>(first)
    registry.required.mockImplementation((service) =>
      service === projectSessionService
        ? {
            currentSession,
            listFiles: () => [],
          }
        : services.required(service)
    )
    registry.optional.mockImplementation((service) =>
      service === projectSessionService
        ? {
            currentSession,
            listFiles: () => [],
          }
        : services.optional(service)
    )
    render(
      <MemoryRouter>
        <ProjectRoute />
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
      currentSession.value = second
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
  it('launches the open-editor command and preserves buffers when the workspace remounts', async () => {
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
        <ProjectView settingsBasePath="/project/fixture" session={session} />
      </MemoryRouter>
    )
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Open editor',
      })
    )
    expect(commands.send).toHaveBeenCalledWith({
      type: 'Find and select command',
      data: {
        name: OPEN_EDITOR_COMMAND.name,
        groupId: OPEN_EDITOR_COMMAND.groupId,
      },
    })
    const command = services
      .get(commandsFacet)
      .find(({ id }) => id === OPEN_EDITOR_COMMAND.id)!
    await act(async () => {
      await command.onSubmit({
        src: '/projects/Bracket/main.kcl',
      })
    })
    const editor = services.required(editorsService).editors.value[0]
    expect(editor.contents.value).toBe('loaded contents')
    expect(readFile).toHaveBeenCalledWith('/projects/Bracket/main.kcl')
    expect(
      screen.getByRole('tab', {
        name: 'main.kcl',
      })
    ).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tabpanel')).toContainElement(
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
        <ProjectView settingsBasePath="/project/fixture" session={session} />
      </MemoryRouter>
    )
    expect(screen.getByRole('tabpanel')).toContainElement(
      codeSurface(services.required(editorsService), editor).dom
    )
  })
})
