import { defaultGlobalStatusBarItems } from '@src/components/StatusBar/defaultStatusBarItems'
import { isDesktop } from '@src/lib/isDesktop'
import { getReleaseUrl } from '@src/routes/utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@src/lib/isDesktop', () => ({
  isDesktop: vi.fn(),
}))
vi.mock('@src/components/HelpMenu', () => ({
  HelpMenu: vi.fn(),
}))
vi.mock('@src/components/StatusBar/AutoUpdateDownloadStatus', () => ({
  AutoUpdateDownloadStatus: vi.fn(),
}))
vi.mock('@src/components/StatusBar/AutoUpdateReadyStatus', () => ({
  AutoUpdateReadyStatus: vi.fn(),
}))
vi.mock('@src/components/environment/Environment', () => ({
  EnvironmentChip: vi.fn(),
  EnvironmentDescription: vi.fn(),
}))

const mockedIsDesktop = vi.mocked(isDesktop)

describe('defaultGlobalStatusBarItems', () => {
  beforeEach(() => {
    mockedIsDesktop.mockReset()
  })

  it('shows the app version in the desktop status bar', () => {
    const appVersion = '1.2.3'
    mockedIsDesktop.mockReturnValue(true)

    expect(
      defaultGlobalStatusBarItems({
        appVersion,
      })[0]
    ).toEqual({
      id: 'version',
      arrangement: { label: 'App version', icon: 'kcl' },
      element: 'externalLink',
      label: `v${appVersion}`,
      href: getReleaseUrl(appVersion),
      toolTip: {
        children: 'View this version on GitHub',
      },
    })
  })

  it('keeps desktop release and update controls out of the web status bar', () => {
    mockedIsDesktop.mockReturnValue(false)

    const progress = {
      percent: 50,
      transferred: 5,
      total: 10,
      delta: 5,
      bytesPerSecond: 1,
    }
    for (const ready of [null, { version: '1.2.3' }]) {
      const ids = defaultGlobalStatusBarItems({
        appVersion: 'fe581ff',
        autoUpdateDownloadProgress: progress,
        autoUpdateReady: ready,
        onRestartToUpdate: vi.fn(),
      }).map((item) => item.id)
      expect(ids).not.toContain('version')
      expect(ids).not.toContain('auto-update-download-status')
      expect(ids).not.toContain('auto-update-ready-status')
    }
  })
})
