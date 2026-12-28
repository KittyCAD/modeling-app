import { createDismissals } from '@src/lib/announcements/dismissals'
import { signal } from '@preact/signals-core'
import {
  AnnouncementBanners,
  Announcements,
} from '@src/components/Announcements'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@src/lib/isDesktop', () => ({ isDesktop: () => false }))

const account = (accountId: string) =>
  createDismissals({
    accountId,
    environment: 'zoo.dev',
    directory: { read: async () => undefined, create: async () => true },
  })
const current = signal(account('alex'))
vi.mock('@src/lib/boot', () => ({
  useApp: () => ({ registry: { optional: () => current } }),
}))
beforeEach(() => {
  current.value = account('alex')
})

const popup = {
  id: 'release',
  title: 'Introducing Multi-chat',
  body: 'Run chats in parallel.',
  tag: 'zds_popup',
}
const banner = { id: 'update', title: 'Maintenance', tag: 'update' }
const video = {
  url: 'https://zoo.dev/demo.mp4',
  cover_url: 'https://zoo.dev/cover.jpg',
}

function respondWith(...items: unknown[]) {
  vi.stubGlobal('fetch', async () => Response.json({ items, next_page: null }))
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('Home announcements', () => {
  it('shares one popup and one feed across the active workspace and its Welcome panes', async () => {
    const fetchFeed = vi.fn(async () =>
      Response.json({ items: [popup, banner] })
    )
    vi.stubGlobal('fetch', fetchFeed)
    const home = (
      <Announcements popupUserId="alex">
        <p>Home</p>
      </Announcements>
    )
    const view = render(home)
    const dialog = await screen.findByRole('dialog', { name: popup.title })
    expect(screen.queryByText(banner.title)).toBeNull()

    view.rerender(
      <Announcements popupUserId="alex">
        <AnnouncementBanners />
        <AnnouncementBanners />
      </Announcements>
    )
    expect(screen.getAllByText(banner.title)).toHaveLength(2)
    expect(screen.getByRole('dialog')).toBe(dialog)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Dismiss' }))
    view.rerender(home)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(fetchFeed).toHaveBeenCalledOnce()
  })

  it('skips an invalid popup marker without losing banners', async () => {
    respondWith({ ...popup, id: '../outside' }, banner)
    const read = vi.spyOn(current.value, 'shouldShow')
    render(<Announcements popupUserId="alex" />)
    await screen.findByText(banner.title)
    expect(read).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('opens a modal with on-demand video and keeps banners separate', async () => {
    const resume = vi.fn()
    const suspend = vi.fn(() => resume)
    const transport = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({
          items: [banner, { id: 'tip', title: 'Tip', tag: 'zds_hotspot' }],
          next_page: 'more',
        })
      )
      .mockResolvedValueOnce(
        Response.json({ items: [{ ...popup, video }], next_page: null })
      )
    vi.stubGlobal('fetch', transport)
    render(<Announcements popupUserId="alex" suspendShortcuts={suspend} />)

    const modal = await screen.findByRole('dialog', { name: popup.title })
    expect(modal.getAttribute('aria-modal')).toBe('true')
    expect(suspend).toHaveBeenCalledOnce()
    const dialog = within(modal)
    expect(screen.getAllByTestId('announcement-banner')).toHaveLength(1)
    expect(screen.getByText(banner.title)).toBeTruthy()
    expect(screen.queryByText('Tip')).toBeNull()

    const player = dialog.getByLabelText<HTMLVideoElement>(popup.title)
    expect(player.src).toBe(video.url)
    expect(player.getAttribute('poster')).toBe(video.cover_url)
    expect(player.muted).toBe(true)
    expect(player.hasAttribute('autoplay')).toBe(false)
    const sound = dialog.getByRole('button', { name: 'Sound' })
    fireEvent.click(sound)
    expect(player.muted).toBe(false)
    fireEvent.volumeChange(player)
    expect(sound.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(sound)
    expect(player.muted).toBe(true)
    fireEvent.error(player)
    expect(dialog.queryByRole('button', { name: 'Sound' })).toBeNull()
    expect(dialog.getByText(popup.body)).toBeTruthy()
    fireEvent.click(dialog.getByRole('button', { name: 'Close announcement' }))
    expect(resume).toHaveBeenCalledOnce()
  })

  it('does not open over another dialog on Home', async () => {
    respondWith(popup, banner)
    render(
      <>
        <div role="dialog" aria-modal="true">
          Create project
        </div>
        <Announcements popupUserId="alex" />
      </>
    )
    await screen.findByText(banner.title)
    expect(screen.queryByText(popup.title)).toBeNull()
  })

  it('uses a cover on its own as an image and falls back to the message on load errors', async () => {
    respondWith({ ...popup, video: { cover_url: video.cover_url } })
    render(<Announcements popupUserId="alex" />)
    const image = await screen.findByRole('img', { name: popup.title })
    expect(image.getAttribute('src')).toBe(video.cover_url)
    expect(screen.queryByRole('button', { name: 'Sound' })).toBeNull()
    fireEvent.error(image)
    expect(screen.queryByRole('img', { name: popup.title })).toBeNull()
    expect(screen.getByText(popup.body)).toBeTruthy()
  })

  it('only shows the newest popup and remembers dismissal per account and announcement ID', async () => {
    respondWith(
      popup,
      { ...popup, id: 'older', title: 'Previous popup' },
      banner
    )
    const first = render(<Announcements popupUserId="alex" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    first.unmount()

    respondWith({ ...popup, title: 'Edited title' }, banner)
    const next = render(<Announcements popupUserId="alex" />)
    await screen.findByText(banner.title)
    expect(screen.queryByRole('dialog')).toBeNull()
    current.value = account('sam')
    next.rerender(<Announcements popupUserId="sam" />)
    expect(
      await screen.findByRole('dialog', { name: 'Edited title' })
    ).toBeTruthy()
    next.unmount()

    current.value = account('alex')
    respondWith({ ...popup, id: 'new' })
    render(<Announcements popupUserId="alex" />)
    expect(await screen.findByRole('dialog')).toBeTruthy()
  })

  it('keeps banners visible when popups are disabled and rejects unsafe media', async () => {
    respondWith(banner, {
      ...popup,
      video: {
        url: 'https://other.example/movie.mp4',
        cover_url: 'http://example.test/cover.jpg',
      },
    })
    const home = render(<Announcements />)
    await screen.findByText(banner.title)
    expect(screen.queryByText(popup.title)).toBeNull()
    home.rerender(<Announcements popupUserId="alex" />)
    const dialog = await screen.findByRole('dialog')
    expect(dialog.querySelector('video, img')).toBeNull()
    fireEvent.keyDown(
      screen.getByRole('button', { name: 'Close announcement' }),
      { key: 'Escape' }
    )
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
