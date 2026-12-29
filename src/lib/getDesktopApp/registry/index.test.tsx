import { signal } from '@preact/signals-core'
import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import * as desktop from '@src/lib/isDesktop'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import {
  ProjectHeaderSessionContext,
  projectHeaderControls,
} from '@src/lib/projectSession/next/headerContext'
import { projectMenuItemsFacet } from '@src/lib/projectSession/next/projectMenu'
import type { Project } from '@src/lib/projectSession/next/types'
import { homeSidebarItemsFacet } from '@src/registry/contracts/homeSidebar'
import { act, render, screen, within } from '@testing-library/react'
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

  it('offers the viewed version only in a project toolbar with a desktop target', async () => {
    const registry = new Registry()
    await registry.configure([getDesktopAppExtension])
    const items = registry.get(appHeaderEndItemsFacet)
    expect(items).toMatchObject([{ requires: projectHeaderControls }])
    const [{ Component }] = items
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
    vi.useFakeTimers()
    const view = render(
      <ProjectHeaderSessionContext.Provider
        value={{ session, hasValidModel: signal(false) }}
      >
        <Component className="" />
      </ProjectHeaderSessionContext.Provider>
    )
    try {
      const name = 'Open in desktop app'
      const link = screen.getByRole('link', { name })
      expect(link).toHaveAttribute(
        'href',
        `zoo-studio://project/${projectId}?version=aquarium`
      )
      const label = () => screen.queryByText(name, { selector: 'span' })
      expect(label()).toBeVisible()
      act(() => {
        vi.advanceTimersByTime(5000)
      })
      expect(label()).toBeNull()

      const snapshot = project.peek()
      act(() => {
        const { contents, metadata } = snapshot
        project.value = { contents, metadata }
      })
      expect(view.container).toBeEmptyDOMElement()
      act(() => {
        project.value = snapshot
      })
      expect(screen.getByRole('link', { name })).toBeVisible()
      expect(label()).toBeNull()
    } finally {
      vi.useRealTimers()
      localStorage.removeItem('zds.desktopAppButton.seen')
      view.unmount()
      await registry.dispose()
    }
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
