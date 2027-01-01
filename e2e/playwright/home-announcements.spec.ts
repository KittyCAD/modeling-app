import { randomUUID } from 'node:crypto'
import { navigateToAppRoute } from '@e2e/playwright/lib/appTestUtils'
import { expect, test } from '@e2e/playwright/zoo-test'
import type { Announcement } from '@kittycad/lib'

test(
  'Electron plays a muted announcement and remembers dismissal after reload',
  { tag: ['@desktop', '@macos', '@windows'] },
  async ({ page }) => {
    const movie = 'https://zoo.dev/test/announcement.mp4'
    const popup: Announcement = {
      id: randomUUID(),
      title: 'Introducing Multi-chat',
      body: 'Run two chats in parallel.',
      tag: 'zds_popup',
      active: true,
      created_at: '2026-12-17T12:00:00Z',
      updated_at: '2026-12-17T12:00:00Z',
      video: { url: movie },
    }
    const banner = {
      ...popup,
      id: randomUUID(),
      title: 'Maintenance',
      tag: 'update',
      video: undefined,
    }
    const feed = (url: URL) => url.pathname === '/announcements'
    await page.route(movie, (route) =>
      route.fulfill({ path: 'public/isogrid-plate.mp4' })
    )
    await page.route(feed, (route) =>
      route.fulfill({ json: { items: [popup, banner] } })
    )
    try {
      await navigateToAppRoute(page, '/home?workspace=home.dashboard')
      const dialog = page.getByRole('dialog', { name: popup.title })
      const player = dialog.locator('video')
      await expect(player).toHaveJSProperty('muted', true)
      await player.evaluate((video: HTMLVideoElement) => video.play())
      await expect
        .poll(() =>
          player.evaluate((video: HTMLVideoElement) => video.currentTime)
        )
        .toBeGreaterThan(0)
      await dialog.getByRole('button', { name: 'Dismiss' }).click()
      await expect(dialog).toBeHidden()

      // Reload Electron and wait for the same feed to render before checking dismissal.
      await navigateToAppRoute(page, '/home?workspace=home.library')
      await expect(page.getByTestId('announcement-banner')).toContainText(
        banner.title
      )
      await expect(dialog).toBeHidden()
    } finally {
      await page.unroute(feed)
      await page.unroute(movie)
    }
  }
)
