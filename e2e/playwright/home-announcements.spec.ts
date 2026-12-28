import { randomUUID } from 'node:crypto'
import { navigateToAppRoute, reloadApp } from '@e2e/playwright/lib/appTestUtils'
import { expect, test as appTest } from '@e2e/playwright/zoo-test'
import type { Announcement } from '@kittycad/lib'
import type { Locator } from '@playwright/test'

const feed = (url: URL) => url.pathname === '/announcements'
const movie = 'https://zoo.dev/test/announcement.mp4'
const cover = 'https://zoo.dev/test/announcement.png'

const popup = {
  title: 'Introducing Multi-chat',
  body: 'Run two chats in parallel.',
  tag: 'zds_popup',
  active: true,
  created_at: '2026-12-17T12:00:00Z',
  updated_at: '2026-12-17T12:00:00Z',
} satisfies Omit<Announcement, 'id'>
const banner: Announcement = {
  ...popup,
  id: '18022b7f-bdc4-49d5-889e-150443a73a83',
  title: 'Scheduled maintenance',
  body: 'Maintenance starts tomorrow.',
  tag: 'update',
}

const test = appTest.extend<{
  showAnnouncement: (
    workspace: 'home.dashboard' | 'home.library',
    video?: Announcement['video']
  ) => Promise<Locator>
}>({
  showAnnouncement: async ({ page }, provide) => {
    await page.route(movie, (route) =>
      route.fulfill({ path: 'public/wheel-loop.mp4' })
    )
    await page.route(cover, (route) =>
      route.fulfill({ path: 'public/logo192.png' })
    )
    await provide(async (workspace, video) => {
      // A dismissal survives reloads but must not hide another test's popup.
      const items: Announcement[] = [
        { ...popup, id: randomUUID(), video },
        banner,
      ]
      await page.route(feed, (route) => route.fulfill({ json: { items } }))
      await navigateToAppRoute(page, '/home?workspace=' + workspace)
      const dialog = page.getByRole('dialog', { name: popup.title })
      await expect(dialog).toBeVisible()
      return dialog
    })
    await page.unroute(feed)
    await page.unroute(movie)
    await page.unroute(cover)
  },
})

test.describe(
  'Home announcements',
  { tag: ['@desktop', '@macos', '@windows'] },
  () => {
    // Reuse a single Electron worker for the three Home scenarios.
    test.describe.configure({ mode: 'default' })

    test('Home plays the video muted and lets you toggle sound', async ({
      showAnnouncement,
    }) => {
      const dialog = await showAnnouncement('home.dashboard', {
        url: movie,
        cover_url: cover,
      })
      const player = dialog.locator('video')
      await expect(player).toHaveAttribute('poster', cover)
      await expect(player).toHaveJSProperty('paused', true)
      await expect(player).toHaveJSProperty('muted', true)
      await player.evaluate((video: HTMLVideoElement) => video.play())
      await expect
        .poll(() =>
          player.evaluate((video: HTMLVideoElement) => video.currentTime)
        )
        .toBeGreaterThan(0)

      const sound = dialog.getByRole('button', { name: 'Sound' })
      await sound.click()
      await expect(player).toHaveJSProperty('muted', false)
      await expect(sound).toHaveAttribute('aria-pressed', 'true')
      await sound.click()
      await expect(player).toHaveJSProperty('muted', true)
      await expect(sound).toHaveAttribute('aria-pressed', 'false')
      await dialog.getByRole('button', { name: 'Dismiss' }).click()
    })

    test('closing an image in Libraries keeps it closed on Home', async ({
      page,
      showAnnouncement,
    }) => {
      const dialog = await showAnnouncement('home.library', {
        cover_url: cover,
      })
      const image = dialog.getByRole('img', { name: popup.title })
      await expect(image).toBeVisible()
      await image.evaluate((img: HTMLImageElement) => img.decode())
      await expect(dialog.locator('video')).toHaveCount(0)
      await expect(dialog.getByRole('button', { name: 'Sound' })).toHaveCount(0)
      await dialog.getByRole('button', { name: 'Close announcement' }).click()
      await expect(dialog).toBeHidden()
      await page.getByRole('button', { name: 'Try the new layout' }).click()
      await expect(page.getByRole('main', { name: 'Home' })).toBeVisible()
      await expect(dialog).toBeHidden()
    })

    test('dismissing on Home keeps the popup closed in Libraries after reload', async ({
      page,
      showAnnouncement,
    }) => {
      const dialog = await showAnnouncement('home.dashboard')
      await expect(dialog.getByText(popup.body)).toBeVisible()
      await expect(dialog.locator('video, img')).toHaveCount(0)
      await dialog.getByRole('button', { name: 'Dismiss' }).click()
      await expect(dialog).toBeHidden()

      await navigateToAppRoute(page, '/home?workspace=home.library')
      await expect(page.getByTestId('announcement-banner')).toContainText(
        banner.title
      )
      await expect(dialog).toBeHidden()
      await reloadApp(page)
      await expect(page.getByTestId('announcement-banner')).toContainText(
        banner.title
      )
      await expect(dialog).toBeHidden()
      await page
        .getByRole('region', { name: 'Local Libraries' })
        .getByRole('link', { name: 'Manage in Settings' })
        .click()
      await expect(page.getByTestId('project-directory-button')).toBeVisible()
    })
  }
)
