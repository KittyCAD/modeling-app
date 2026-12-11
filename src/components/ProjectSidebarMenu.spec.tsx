import { Popover } from '@headlessui/react'
import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { BrowserRouter } from 'react-router-dom'
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest'
import { contribute, provide, Registry } from 'plankton'
import { createActor, fromTransition } from 'xstate'

import type { App } from '@src/lib/app'
import { StorageName, moduleFsViaModuleImport } from '@src/lib/fs-zds'
import { PATHS } from '@src/lib/paths'
import type { FileEntry, Project } from '@src/lib/project'
import {
  type HomeProjectActionsService,
  homeProjectActionsService,
  homeProjectEntriesFacet,
} from '@src/registry/contracts/homeProjects'

import ProjectSidebarMenu, {
  ProjectBreadcrumbButton,
} from '@src/components/ProjectSidebarMenu'

beforeAll(async () => {
  await moduleFsViaModuleImport({
    type: StorageName.NodeFS,
    options: {},
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

const now = Date.now()
const projectWellFormed = {
  name: '550e8400-e29b-41d4-a716-446655440000',
  title: 'Simple Box',
  path: '/some/path/550e8400-e29b-41d4-a716-446655440000',
  children: [
    {
      name: 'main.kcl',
      path: '/some/path/550e8400-e29b-41d4-a716-446655440000/main.kcl',
      children: [],
    },
  ],
  readWriteAccess: true,
  metadata: {
    created: now,
    modified: now,
    size: 32,
    accessed: null,
    type: null,
    permission: null,
  },
  kcl_file_count: 1,
  directory_count: 0,
  default_file: '/some/path/550e8400-e29b-41d4-a716-446655440000/main.kcl',
} satisfies Project

const nestedFile = {
  name: 'nested-part.kcl',
  path: '/some/path/550e8400-e29b-41d4-a716-446655440000/parts/generated/nested-part.kcl',
  children: null,
} satisfies FileEntry

function renderWithRouter(children: ReactNode) {
  return render(<BrowserRouter>{children}</BrowserRouter>)
}

function renderBreadcrumb() {
  return render(
    <Popover>
      <ProjectBreadcrumbButton project={projectWellFormed} file={nestedFile} />
    </Popover>
  )
}

describe('ProjectSidebarMenu tests', () => {
  test.each([
    ['/projects/bracket', 'local', 'local'],
    ['/__zoo_cloud__/cloud-id', 'remote', 'cloud-only'],
  ] as const)(
    'opens Rename project for %s and respects rename capability',
    async (path, source, status) => {
      const project = { ...projectWellFormed, path }
      const id = `entry:${path}`
      const canRename = vi.fn(() => true)
      const send = vi.fn()
      const actor = createActor(
        fromTransition((state) => state, { commands: [] })
      ).start()
      const registry = new Registry()
      await registry.configure([
        contribute(homeProjectEntriesFacet, () => ({
          id,
          name: project.name,
          title: project.title,
          projectPath: path,
          source,
          status,
          readWriteAccess: true,
        })),
        provide(homeProjectActionsService, {
          canRename,
        } as unknown as HomeProjectActionsService),
      ])
      const app = {
        registry,
        commands: { actor, send },
        settings: {
          useSettings: () => ({ app: { machineApi: { current: false } } }),
        },
        machineManager: { machines: [] },
      } as unknown as App
      const menu = <ProjectSidebarMenu enableMenu app={app} project={project} />
      const { rerender } = renderWithRouter(menu)

      fireEvent.click(screen.getByTestId('project-sidebar-toggle'))
      fireEvent.click(screen.getByRole('button', { name: 'Rename project' }))
      expect(send).toHaveBeenCalledWith({
        type: 'Find and select command',
        data: {
          groupId: 'projects',
          name: 'Rename project',
          argDefaultValues: { oldName: id },
        },
      })

      canRename.mockReturnValue(false)
      rerender(
        <BrowserRouter>
          <ProjectSidebarMenu enableMenu app={app} project={project} />
        </BrowserRouter>
      )
      fireEvent.click(screen.getByTestId('project-sidebar-toggle'))
      expect(
        screen.getByRole('button', { name: 'Rename project' })
      ).toBeDisabled()

      actor.stop()
      await registry.dispose()
    }
  )

  test('Disables popover menu by default', () => {
    renderWithRouter(<ProjectSidebarMenu project={projectWellFormed} />)

    expect(screen.getByTestId('project-name')).toHaveTextContent('Simple Box')
  })

  test('Links the logo to Home', () => {
    renderWithRouter(<ProjectSidebarMenu project={projectWellFormed} />)

    const logoLink = screen.getByTestId('app-logo').closest('a')

    expect(logoLink).toHaveAttribute('href', PATHS.HOME)
    expect(screen.getByRole('tooltip')).toHaveTextContent('Go home')
  })

  test('Shows the full project-relative file path in the breadcrumb', () => {
    renderBreadcrumb()

    expect(screen.getByTestId('app-header-file-name')).toHaveTextContent(
      'parts / generated / nested-part.kcl'
    )
  })

  test('Shows the full breadcrumb tooltip when the path is truncated', async () => {
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(200)
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(100)

    renderBreadcrumb()

    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'Simple Box / parts / generated / nested-part.kcl'
    )
  })
})
