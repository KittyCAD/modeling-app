import {
  keymapFacet,
  matchKeymapKeystrokes,
  MODE_MODELING_KEYMAP_SCOPE,
} from '@src/registry/contracts/keymap'
import { appHeaderStartItemsFacet } from '@src/lib/appHeader/registry/contract'
import { routerService } from '@src/registry/contracts/router'
import { createRouterRegistryService } from '@src/registry/extensions/router'
import type { ZDSProject } from '@src/lib/projectSession'
import legacyProjectMenu from '@src/lib/projectSession/registry/legacyProjectMenu'
import {
  projectSession,
  type ProjectSessionService,
} from '@src/registry/contracts/projectSession'
import type { Project } from '@src/lib/project'
import { createProjectForTest } from '@src/lib/projectTestUtils'
import getDesktopAppExtension from '@src/lib/getDesktopApp/registry'
import { fireEvent, render, screen } from '@testing-library/react'
import { contribute, provide, Registry, type InputOf } from 'plankton'
import { signal } from '@preact/signals-core'
import homeProjectsExtension from '@src/registry/extensions/homeProjects'
import { homeProjectEntriesFacet } from '@src/registry/contracts/homeProjects'
import { projectLibraryTypesFacet } from '@src/registry/contracts/projectLibraries'
import {
  settingsService,
  type SettingsRegistryService,
} from '@src/registry/contracts/settings'
import {
  commandSystemService,
  type CommandSystemService,
} from '@src/registry/contracts/commands'
import type { ReactNode } from 'react'
import { BrowserRouter } from 'react-router-dom'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { createActor, createMachine } from 'xstate'
import projectExplorerExtension from '@src/registry/extensions/projectExplorer'
const originalElectron = window.electron
afterEach(() => {
  window.electron = originalElectron
  vi.restoreAllMocks()
})
const now = Date.now()
const projectWellFormed = createProjectForTest(
  '/some/path/550e8400-e29b-41d4-a716-446655440000',
  {
    name: '550e8400-e29b-41d4-a716-446655440000',
    title: 'Simple Box',
    children: [
      {
        name: 'main.kcl',
        path: '/some/path/550e8400-e29b-41d4-a716-446655440000/main.kcl',
        children: [],
      },
    ],
    metadata: {
      created: now,
      modified: now,
      size: 32,
      accessed: null,
      type: null,
      permission: null,
    },
    kcl_file_count: 1,
    default_file: '/some/path/550e8400-e29b-41d4-a716-446655440000/main.kcl',
  }
) satisfies Project
function renderWithRouter(children: ReactNode) {
  return render(<BrowserRouter>{children}</BrowserRouter>)
}
async function createProjectMenu() {
  const registry = new Registry()
  const commandsActor = createActor(
    createMachine({
      context: {
        commands: [],
      },
    })
  ).start()
  const commands = { actor: commandsActor, send: vi.fn() }
  const router = createRouterRegistryService()
  router.setLocation({ ...router.getLocation(), pathname: '/file/main.kcl' })
  await registry.configure([
    provide(routerService, router),
    projectExplorerExtension,
    legacyProjectMenu,
    provide(projectSession, {
      project: signal({
        projectIORefSignal: signal(projectWellFormed),
        executingFileEntry: signal(undefined),
        executingEditor: signal(null),
      } as unknown as ZDSProject),
    } as ProjectSessionService),
    getDesktopAppExtension,
    homeProjectsExtension,
    contribute(
      homeProjectEntriesFacet,
      () =>
        ({
          id: 'current-project',
          name: projectWellFormed.name,
          title: projectWellFormed.title,
          source: 'local',
          status: 'local',
          localProjectPath: projectWellFormed.path,
          readWriteAccess: true,
          libraryId: 'default-project-directory',
        }) satisfies InputOf<typeof homeProjectEntriesFacet>
    ),
    contribute(projectLibraryTypesFacet, () => ({
      type: 'directory',
      title: 'Directory',
      operations: {
        cloneProjectFrom: { run: async () => undefined },
        cloneProjectTo: { run: async () => undefined },
      },
    })),
    provide(settingsService, {
      current: signal({
        app: {
          machineApi: { current: false },
          libraries: {
            current: [
              {
                type: 'directory',
                title: 'Local projects',
                path: '/some/path',
              },
            ],
          },
        },
      }),
    } as unknown as SettingsRegistryService),
    provide(commandSystemService, commands as unknown as CommandSystemService),
  ])
  return {
    registry,
    router,
    Menu: registry
      .get(appHeaderStartItemsFacet)
      .find((item) => item.id === 'project.menu')!.Component,
    dispose: async () => {
      commandsActor.stop()
      await registry.dispose()
    },
  }
}
describe('project explorer project menu', () => {
  test('keeps Modeling shortcuts independent of panes and releases legacy import outside file routes', async () => {
    const { registry, router, dispose } = await createProjectMenu()
    try {
      const match = (chord: string) =>
        matchKeymapKeystrokes(
          registry.get(keymapFacet),
          [MODE_MODELING_KEYMAP_SCOPE],
          [chord]
        )
      expect(match('ctrl+shift+e')).toMatchObject({
        type: 'full',
        item: { command: 'modeling:Export' },
      })
      expect(match('ctrl+shift+m')).toMatchObject({
        type: 'full',
        item: { command: 'modeling:Make' },
      })
      expect(match('mod+alt+l')).toMatchObject({
        type: 'full',
        item: { command: 'project.add-file' },
      })
      router.setLocation({
        ...router.getLocation(),
        pathname: '/project/another',
      })
      expect(match('mod+alt+l')).toEqual({ type: 'none' })
    } finally {
      await dispose()
    }
  })
  test('shows the contributed desktop app link on web', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Chrome')
    const { Menu, dispose } = await createProjectMenu()
    try {
      renderWithRouter(<Menu className="" />)
      fireEvent.click(screen.getByTestId('project-sidebar-toggle'))
      const downloadLink = await screen.findByTestId(
        'project-menu-get-desktop-app'
      )
      expect(downloadLink).toHaveAttribute(
        'href',
        expect.stringContaining('/design-studio/download')
      )
      expect(screen.queryByLabelText('download')).not.toBeInTheDocument()
      expect(downloadLink.closest('li')?.nextElementSibling).toBe(
        screen.getByText('Go to Home').closest('li')
      )
    } finally {
      await dispose()
    }
  })
  test('hides the contributed desktop app link on desktop', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Electron')
    const { Menu, dispose } = await createProjectMenu()
    try {
      renderWithRouter(<Menu className="" />)
      fireEvent.click(screen.getByTestId('project-sidebar-toggle'))
      expect(
        screen.queryByTestId('project-menu-get-desktop-app')
      ).not.toBeInTheDocument()
    } finally {
      await dispose()
    }
  })
  test.each(['Chrome', 'Electron'])(
    'omits Duplicate project from the modeling-view menu in %s',
    async (userAgent) => {
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent)
      const { Menu, dispose } = await createProjectMenu()
      try {
        renderWithRouter(<Menu className="" />)
        fireEvent.click(screen.getByTestId('project-sidebar-toggle'))
        expect(
          screen.getByRole('button', { name: /Project settings/ })
        ).toBeVisible()
        expect(
          screen.queryByRole('button', { name: 'Duplicate project' })
        ).not.toBeInTheDocument()
      } finally {
        await dispose()
      }
    }
  )
  test('reveals the current project from the contributed menu item on desktop', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Electron')
    const showInFolder = vi.fn()
    window.electron = {
      showInFolder,
      platform: 'darwin',
      os: {
        isMac: false,
      },
    } as unknown as Window['electron']
    const { Menu, dispose } = await createProjectMenu()
    try {
      renderWithRouter(<Menu className="" />)
      fireEvent.click(screen.getByTestId('project-sidebar-toggle'))
      fireEvent.click(
        await screen.findByTestId('project-sidebar-reveal-in-file-explorer')
      )
      expect(showInFolder).toHaveBeenCalledWith(projectWellFormed.path)
    } finally {
      await dispose()
    }
  })
})
