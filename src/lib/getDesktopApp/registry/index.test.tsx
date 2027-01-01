import { posix } from 'node:path'
import { AppToaster } from '@src/components/AppToaster'
import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import accountMenu from '@src/lib/auth/registry/accountMenu'
import {
  accountMenuLinksFacet,
  type AuthRegistryService,
  authService,
} from '@src/lib/auth/registry/contract'
import {
  cloudStorageService,
  type CloudStorageService,
} from '@src/lib/cloudProjects/registry/contract'
import { runCommand } from '@src/lib/commands/operation'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import fsZds from '@src/lib/fs-zds'
import { DesktopAppButton } from '@src/lib/getDesktopApp/GetDesktopApp'
import * as desktop from '@src/lib/isDesktop'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { commandsFacet } from '@src/registry/contracts/commands'
import { projectMenuItemsFacet } from '@src/lib/projectSession/next/projectMenu'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { provide, Registry, slot } from 'plankton'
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

  it('omits desktop actions in Electron', async () => {
    using detect = vi.spyOn(desktop, 'isDesktop')
    detect.mockReturnValue(true)
    await using registry = new Registry()
    await registry.configure([getDesktopAppExtension])
    expect(registry.get(appHeaderEndItemsFacet)).toHaveLength(0)
    expect(registry.get(accountMenuLinksFacet)).toHaveLength(0)
    expect(registry.get(projectMenuItemsFacet)).toHaveLength(0)
  })

  it('adds and removes the download link while the account menu is open', async () => {
    await using registry = new Registry()
    const extension = slot([])
    await registry.configure([
      accountMenu,
      provide(authService, { useUser: () => undefined } as AuthRegistryService),
      extension,
    ])
    const [{ Component }] = registry.get(appHeaderEndItemsFacet)
    render(<Component className="" />)
    fireEvent.click(screen.getByTestId('user-sidebar-toggle'))
    const download = () =>
      screen.queryByRole('link', { name: 'Download desktop app' })

    await act(() => registry.replace(extension, [getDesktopAppExtension]))
    expect(download()?.getAttribute('href')).toContain(
      '/design-studio/download'
    )

    await act(() => registry.replace(extension, []))
    expect(download()).toBeNull()
    expect(registry.get(projectMenuItemsFacet)).toHaveLength(0)
    expect(screen.getByTestId('user-dropdown')).toBeVisible()
  })

  it('keeps the tab menu bound to Aquarium and rejects its stale command after switching tabs', async () => {
    using join = vi.spyOn(fsZds, 'join')
    join.mockImplementation((...parts) => posix.join(...parts))
    using launch = vi.spyOn(window.location, 'href', 'set')
    launch.mockImplementation(() => {})
    await using registry = new Registry()
    const projects = createProjectSessionService(testFileOperations)
    const storage = { type: 'cloud', projectId } as const
    const root = '/cloud'
    await registry.configure([
      getDesktopAppExtension,
      provide(cloudStorageService, { root } as CloudStorageService),
      provide(projectSessionService, projects),
    ])
    expect(registry.get(commandsFacet)).toHaveLength(0)
    const aquarium = projects.openProject({
      contents: { name: 'Plate', path: '/snapshot', children: [] },
      metadata: { title: 'Plate', readWriteAccess: false },
      version: {
        origin: storage,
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
    expect(download.getAttribute('href')).toContain('/design-studio/download')

    const release = projects.retain(aquarium)
    if (release instanceof Error) throw release
    const path = posix.join(root, projectId)
    projects.openProject({
      contents: { name: 'Plate', path, children: [] },
      metadata: { title: 'Plate', readWriteAccess: true },
      storage,
    })
    expect(registry.get(commandsFacet)[0].name).toBe(name)
    expect(await runCommand(command)).toBeInstanceOf(Error)
    expect(launch).toHaveBeenCalledTimes(1)

    const [item] = registry.get(projectMenuItemsFacet)
    expect(item.isVisible?.(aquarium)).toBe(true)
    render(<item.Component session={aquarium} className="" close={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name }))
    expect(launch).toHaveBeenNthCalledWith(2, href)
    release()
    expect(item.isVisible?.(aquarium)).toBe(false)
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
})
