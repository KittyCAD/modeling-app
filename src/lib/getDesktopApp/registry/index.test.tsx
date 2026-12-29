import { signal } from '@preact/signals-core'
import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import * as desktop from '@src/lib/isDesktop'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { ProjectHeaderSessionContext } from '@src/lib/projectSession/next/headerContext'
import { projectMenuItemsFacet } from '@src/lib/projectSession/next/projectMenu'
import type { Project } from '@src/lib/projectSession/next/types'
import { settingsLink } from '@src/lib/settings/navigation'
import { libraryView } from '@src/lib/workspaces/presets'
import { WorkspaceSelectionContext } from '@src/lib/workspaces/WorkspacePicker'
import { homeSidebarItemsFacet } from '@src/registry/contracts/homeSidebar'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { Registry } from 'plankton'
import { describe, expect, it, vi } from 'vitest'
import getDesktopAppExtension from '.'

describe('get desktop app extension', () => {
  it('omits desktop app actions in Electron', async () => {
    const detect = vi.spyOn(desktop, 'isDesktop').mockReturnValue(true)
    const registry = new Registry()
    try {
      await registry.configure([getDesktopAppExtension])
      expect(registry.get(appHeaderEndItemsFacet)).toHaveLength(0)
      expect(registry.get(projectMenuItemsFacet)).toHaveLength(0)
      expect(registry.get(homeSidebarItemsFacet)).toHaveLength(0)
    } finally {
      detect.mockRestore()
      await registry.dispose()
    }
  })

  it('opens the viewed version and offers only download without a handoff target', async () => {
    const registry = new Registry()
    await registry.configure([getDesktopAppExtension])
    const [{ Component }] = registry
      .get(appHeaderEndItemsFacet)
      .filter((item) => item.requires)
    const projectId = '12902000-0000-4000-8000-000000000091'
    const { signal: lifetime } = new AbortController()
    const project = signal<Project>({
      contents: { name: 'Plate', path: '/snapshot', children: [] },
      metadata: { title: 'Plate', readWriteAccess: false },
      version: {
        origin: { type: 'cloud', projectId },
        versionId: 'aquarium',
        label: 'aquarium',
        caseSensitive: true,
        signal: lifetime,
      },
    })
    const session = { project, signal: lifetime } as OpenProjectSession
    const view = render(
      <ProjectHeaderSessionContext.Provider
        value={{ session, hasValidModel: signal(false) }}
      >
        <Component className="" />
      </ProjectHeaderSessionContext.Provider>
    )
    try {
      expect(
        screen.getByRole('link', { name: 'Open in desktop app' })
      ).toHaveAttribute(
        'href',
        `zoo-studio://project/${projectId}?version=aquarium`
      )
      fireEvent.click(
        screen.getByRole('button', { name: 'Desktop app options' })
      )
      expect(
        await screen.findByRole('menuitem', { name: 'Download desktop app' })
      ).toHaveAttribute(
        'href',
        expect.stringContaining('/design-studio/download')
      )
      act(() => {
        const { contents, metadata } = project.peek()
        project.value = { contents, metadata }
      })
      expect(
        screen.getByRole('link', { name: 'Download desktop app' })
      ).toBeVisible()
      expect(
        screen.queryByRole('link', { name: 'Open in desktop app' })
      ).toBeNull()
    } finally {
      view.unmount()
      await registry.dispose()
    }
  })

  it('offers download in the Home toolbar without duplicating it in Libraries', async () => {
    await using registry = new Registry()
    await registry.configure([getDesktopAppExtension])
    const [{ Component }] = registry
      .get(appHeaderEndItemsFacet)
      .filter((item) => !item.requires)
    const selection = {
      options: [],
      select: vi.fn(),
      settings: settingsLink({ pathname: '/home', search: '' }),
    }
    const header = (id: string) => (
      <WorkspaceSelectionContext.Provider
        value={{ ...selection, workspace: { ...libraryView, id } }}
      >
        <Component className="" />
      </WorkspaceSelectionContext.Provider>
    )
    const view = render(header('home.dashboard'))
    expect(
      screen.getByRole('link', { name: 'Download desktop app' })
    ).toHaveAttribute(
      'href',
      expect.stringContaining('/design-studio/download')
    )
    view.rerender(header(libraryView.id))
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('contributes the download link to the Libraries sidebar', async () => {
    const registry = new Registry()
    await registry.configure([getDesktopAppExtension])
    const HomeComponent = registry.get(homeSidebarItemsFacet)[0].Component

    render(<HomeComponent className="home-class" />)

    const link = screen.getByRole('link', { name: 'Get desktop app' })
    expect(link).toHaveAttribute(
      'href',
      expect.stringContaining('/design-studio/download')
    )
    expect(
      within(screen.getByTestId('home-get-desktop-app')).getByLabelText(
        'download'
      )
    ).toBeVisible()
    await registry.dispose()
  })
})
