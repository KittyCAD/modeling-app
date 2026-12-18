import { expect, test as appTest } from '@e2e/playwright/zoo-test'
import type { Announcement } from '@kittycad/lib'
import type { Locator } from '@playwright/test'

const feed = (url: URL) => url.pathname === '/announcements'
const movie = 'https://zoo.dev/test/announcement.mp4'
const cover = 'https://zoo.dev/test/announcement.png'

const popup = {
  id: '238a42fa-928d-4131-83f8-c09d1c54ade7',
  title: 'Introducing Multi-chat',
  body: 'Run two chats in parallel.',
  tag: 'zds_popup',
  active: true,
  created_at: '2026-12-17T12:00:00Z',
  updated_at: '2026-12-17T12:00:00Z',
} satisfies Announcement
const banner: Announcement = {
  ...popup,
  id: '18022b7f-bdc4-49d5-889e-150443a73a83',
  title: 'Scheduled maintenance',
  body: 'Maintenance starts tomorrow.',
  tag: 'update',
}

const test = appTest.extend<{
  showAnnouncement: (video?: Announcement['video']) => Promise<Locator>
}>({
  showAnnouncement: async ({ page }, provide) => {
    await page.route(movie, (route) =>
      route.fulfill({ path: 'public/wheel-loop.mp4' })
    )
    await page.route(cover, (route) =>
      route.fulfill({ path: 'public/logo192.png' })
    )
    await provide(async (video) => {
      await page.route(feed, (route) =>
        route.fulfill({ json: { items: [{ ...popup, video }, banner] } })
      )
      await page.reload()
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

    test('plays the video muted and lets you toggle sound', async ({
      showAnnouncement,
    }) => {
      const dialog = await showAnnouncement({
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

    test('shows a standalone image without playback controls', async ({
      showAnnouncement,
    }) => {
      const dialog = await showAnnouncement({ cover_url: cover })
      const image = dialog.getByRole('img', { name: popup.title })
      await expect(image).toBeVisible()
      await image.evaluate((img: HTMLImageElement) => img.decode())
      await expect(dialog.locator('video')).toHaveCount(0)
      await expect(dialog.getByRole('button', { name: 'Sound' })).toHaveCount(0)
      await dialog.getByRole('button', { name: 'Close announcement' }).click()
      await expect(dialog).toBeHidden()
    })

    test('dismissing a text popup keeps Home usable after reload', async ({
      page,
      homePage,
      showAnnouncement,
    }) => {
      const dialog = await showAnnouncement()
      await expect(dialog.getByText(popup.body)).toBeVisible()
      await expect(dialog.locator('video, img')).toHaveCount(0)
      await dialog.getByRole('button', { name: 'Dismiss' }).click()
      await expect(dialog).toBeHidden()

      await page.reload()
      await expect(page.getByTestId('announcement-banner')).toContainText(
        banner.title
      )
      await expect(dialog).toBeHidden()
      await homePage.projectsLoaded()
      await page.getByTestId('project-directory-settings-link').click()
      await expect(page.getByTestId('project-directory-button')).toBeVisible()
    })
  }
)
