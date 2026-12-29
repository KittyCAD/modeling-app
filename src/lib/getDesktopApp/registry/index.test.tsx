import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import { DesktopAppButton } from '@src/lib/getDesktopApp/GetDesktopApp'
import * as desktop from '@src/lib/isDesktop'
import { projectHeaderControls } from '@src/lib/projectSession/next/headerContext'
import { projectMenuItemsFacet } from '@src/lib/projectSession/next/projectMenu'
import type { Project } from '@src/lib/projectSession/next/types'
import { homeSidebarItemsFacet } from '@src/registry/contracts/homeSidebar'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { Registry } from 'plankton'
import { afterEach, describe, expect, it, vi } from 'vitest'
import getDesktopAppExtension from '.'

describe('get desktop app extension', () => {
  afterEach(() => {
    vi.useRealTimers()
    localStorage.removeItem('zds.desktopAppButton.seen')
  })

  it('omits desktop app actions in Electron', async () => {
    using detect = vi.spyOn(desktop, 'isDesktop')
    detect.mockReturnValue(true)
    await using registry = new Registry()
    await registry.configure([getDesktopAppExtension])
    expect(registry.get(appHeaderEndItemsFacet)).toHaveLength(0)
    expect(registry.get(projectMenuItemsFacet)).toHaveLength(0)
    expect(registry.get(homeSidebarItemsFacet)).toHaveLength(0)
  })

  it('keeps the version link expanded while hovered or focused, then stays compact', () => {
    vi.useFakeTimers()
    const projectId = '12902000-0000-4000-8000-000000000091'
    const project: Project = {
      contents: { name: 'Plate', path: '/snapshot', children: [] },
      metadata: { title: 'Plate', readWriteAccess: false },
      version: {
        origin: { type: 'cloud', projectId },
        versionId: 'aquarium',
        label: 'aquarium',
        caseSensitive: true,
        signal: new AbortController().signal,
      },
    }
    const view = render(<DesktopAppButton project={project} />)
    const name = 'Open in desktop app'
    const link = screen.getByRole('link', { name })
    expect(link).toHaveAttribute(
      'href',
      `zoo-studio://project/${projectId}?version=aquarium`
    )
    const label = () => screen.queryByText(name, { selector: 'span' })

    fireEvent.pointerEnter(link)
    act(() => {
      vi.advanceTimersByTime(5000)
    })
    expect(label()).toBeVisible()
    fireEvent.focus(link)
    fireEvent.pointerLeave(link)
    expect(label()).toBeVisible()
    fireEvent.blur(link)
    expect(label()).toBeNull()

    view.unmount()
    render(<DesktopAppButton project={project} />)
    fireEvent.pointerEnter(screen.getByRole('link', { name }))
    expect(label()).toBeNull()
  })

  it('offers Open on projects and the download in the Libraries sidebar', async () => {
    await using registry = new Registry()
    await registry.configure([getDesktopAppExtension])
    expect(registry.get(appHeaderEndItemsFacet)).toMatchObject([
      { requires: projectHeaderControls },
    ])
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
  })
})
