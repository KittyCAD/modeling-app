import { expect, it } from 'vitest'
import {
  readSettingsSection,
  settingsLink,
  withoutSettings,
} from '@src/lib/settings/navigation'

it.each(['/home', '/local/%2Fmy%20project', '/project/telemetry'])(
  'restores a shared section over %s without relying on history state',
  (pathname) => {
    const search =
      pathname === '/home' ? '?library=settings' : '?file=part.kcl&tag=a&tag=b'
    const section = { tab: 'user', target: 'a # target' } as const
    const link = settingsLink(
      {
        pathname,
        search,
        key: 'original',
        state: { newWorkspaceTab: 'independent' },
      },
      section
    )
    expect(link.replace).toBe(false)
    expect(link.state.workspaceTabId).toBe('independent-tab:original')
    const url = new URL(link.to, 'https://example.org')
    expect(url.pathname).toBe(pathname)
    const direct = {
      pathname: url.pathname,
      search: url.search,
      hash: url.hash,
      state: null,
      key: 'direct',
    }
    expect(readSettingsSection(direct)).toEqual(section)
    expect(withoutSettings(direct)).toMatchObject({
      pathname,
      search,
      hash: '',
    })
  }
)

it('discards an invalid visit and falls back to the bookmarked section', () => {
  const link = {
    pathname: '/home',
    search: '?settings=user',
    hash: '#workspaces',
    state: { settings: { section: { tab: 'unknown' }, fromApp: true } },
  }
  expect(readSettingsSection(link)).toEqual({
    tab: 'user',
    target: 'workspaces',
  })
  expect(settingsLink(link, { tab: 'plugins' }).state.settings.fromApp).toBe(
    false
  )
})
