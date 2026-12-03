import { homeSidebarItemsFacet } from '@src/registry/contracts/homeSidebar'
import { statusBarLocalItemsFacet } from '@src/registry/contracts/statusBar'
import { StatusBar } from '@src/components/StatusBar/StatusBar'
import { MemoryRouter } from 'react-router-dom'
import { render, screen, within } from '@testing-library/react'
import { Registry } from 'plankton'
import { describe, expect, it } from 'vitest'
import getDesktopAppExtension from '.'

describe('get desktop app extension', () => {
  it('contributes the download link to the Home status bar', async () => {
    const registry = new Registry()
    await registry.configure([getDesktopAppExtension])
    expect(registry.get(homeSidebarItemsFacet)).toEqual([])
    const items = registry.get(statusBarLocalItemsFacet)
    expect(items[0].scopes).toEqual(['home'])
    render(
      <MemoryRouter>
        <StatusBar globalItems={[]} localItems={items} />
      </MemoryRouter>
    )

    const link = screen.getByRole('link', { name: 'Get desktop app' })
    expect(
      within(document.getElementById('statusbar-locals')!).getByRole('link', {
        name: 'Get desktop app',
      })
    ).toBe(link)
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
