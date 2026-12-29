import { AppToaster } from '@src/components/AppToaster'
import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import { runCommand } from '@src/lib/commands/operation'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { DesktopAppButton } from '@src/lib/getDesktopApp/GetDesktopApp'
import * as desktop from '@src/lib/isDesktop'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { projectHeaderControls } from '@src/lib/projectSession/next/headerContext'
import { projectMenuItemsFacet } from '@src/lib/projectSession/next/projectMenu'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { commandsFacet } from '@src/registry/contracts/commands'
import { homeSidebarItemsFacet } from '@src/registry/contracts/homeSidebar'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { provide, Registry } from 'plankton'
import toast from 'react-hot-toast'
import { afterEach, describe, expect, it, vi } from 'vitest'
import getDesktopAppExtension from '.'

describe('get desktop app extension', () => {
  const name = 'Open in desktop app'
  const projectId = '12902000-0000-4000-8000-000000000091'
  const href = `zoo-studio://project/${projectId}?version=aquarium`

  afterEach(() => {
    act(() => toast.remove())
    vi.useRealTimers()
    localStorage.removeItem('zds.desktopAppButton.seen')
  })

  it('omits desktop app actions in Electron', async () => {
    using detect = vi.spyOn(desktop, 'isDesktop')
    detect.mockReturnValue(true)
    await using registry = new Registry()
    await registry.configure([getDesktopAppExtension])
    expect(registry.get(commandsFacet)).toHaveLength(0)
    expect(registry.get(appHeaderEndItemsFacet)).toHaveLength(0)
    expect(registry.get(projectMenuItemsFacet)).toHaveLength(0)
    expect(registry.get(homeSidebarItemsFacet)).toHaveLength(0)
  })

  it('offers the command for the active cloud version and rejects stale targets', async () => {
    using launch = vi.spyOn(window.location, 'href', 'set')
    launch.mockImplementation(() => {})
    await using registry = new Registry()
    const projects = createProjectSessionService(testFileOperations)
    await registry.configure([
      getDesktopAppExtension,
      provide(projectSessionService, projects),
    ])
    expect(registry.get(commandsFacet)).toHaveLength(0)
    projects.openProject({
      contents: { name: 'Plate', path: '/snapshot', children: [] },
      metadata: { title: 'Plate', readWriteAccess: false },
      version: {
        origin: { type: 'cloud', projectId },
        versionId: 'aquarium',
        label: 'aquarium',
        caseSensitive: true,
        signal: new AbortController().signal,
      },
    })
    const [command] = registry.get(commandsFacet)
    expect(command).toMatchObject({ name, groupId: 'projects' })
    render(<AppToaster />)
    await act(async () => {
      await runCommand(command)
    })
    expect(launch).toHaveBeenCalledWith(href)
    const download = screen.getByRole('link', { name: 'Download desktop app' })
    expect(download).toHaveAttribute(
      'href',
      expect.stringContaining('/design-studio/download')
    )
    expect(download).toHaveAttribute('target', '_blank')
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(download).not.toBeInTheDocument()

    projects.closeProject()
    expect(await runCommand(command)).toBeInstanceOf(Error)
    expect(launch).toHaveBeenCalledTimes(1)
  })

  it('keeps the version link expanded while hovered or focused, then stays compact', () => {
    vi.useFakeTimers()
    const view = render(<DesktopAppButton href={href} />)
    const link = screen.getByRole('link', { name })
    expect(link).toHaveAttribute('href', href)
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
    render(<DesktopAppButton href={href} />)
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
