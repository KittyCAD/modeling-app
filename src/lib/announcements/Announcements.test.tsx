import { createDismissals } from '@src/lib/announcements/dismissals'
import { signal } from '@preact/signals-core'
import {
  Announcements,
  LatestAnnouncementPopup,
} from '@src/components/Announcements'
import { Registry } from 'plankton'
import announcements from '@src/lib/announcements/registry'
import { announcementFeed } from '@src/lib/announcements/registry/contract'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@src/lib/isDesktop', () => ({ isDesktop: () => false }))

const account = (accountId: string) =>
  createDismissals({
    accountId,
    environment: 'zoo.dev',
    directory: { read: async () => undefined, create: async () => true },
  })
const current = signal(account('alex'))
let registry: Registry
vi.mock('@src/lib/boot', () => ({
  useApp: () => ({
    registry: {
      optional: (service: unknown) =>
        service === announcementFeed
          ? registry.required(announcementFeed)
          : current,
    },
  }),
}))
beforeEach(async () => {
  registry = new Registry()
  await registry.configure([announcements])
  current.value = account('alex')
})

function Home({
  popupUserId,
  suspendShortcuts,
}: {
  popupUserId?: string
  suspendShortcuts?: () => () => void
}) {
  return (
    <>
      {popupUserId && (
        <LatestAnnouncementPopup
          userId={popupUserId}
          suspendShortcuts={suspendShortcuts}
        />
      )}
      <Announcements />
    </>
  )
}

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

afterEach(async () => {
  cleanup()
  await registry.dispose()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('Home announcements', () => {
  it('skips an invalid popup marker without losing banners', async () => {
    respondWith({ ...popup, id: '../outside' }, banner)
    const read = vi.spyOn(current.value, 'shouldShow')
    render(<Home popupUserId="alex" />)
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
    render(<Home popupUserId="alex" suspendShortcuts={suspend} />)

    const modal = await screen.findByRole('dialog', { name: popup.title })
    expect(modal.getAttribute('aria-modal')).toBe('true')
    expect(transport).toHaveBeenCalledTimes(2)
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
        <Home popupUserId="alex" />
      </>
    )
    await screen.findByText(banner.title)
    expect(screen.queryByText(popup.title)).toBeNull()
  })

  it('uses a cover on its own as an image and falls back to the message on load errors', async () => {
    respondWith({ ...popup, video: { cover_url: video.cover_url } })
    render(<Home popupUserId="alex" />)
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
    const first = render(<Home popupUserId="alex" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    first.unmount()

    respondWith({ ...popup, title: 'Edited title' }, banner)
    const next = render(<Home popupUserId="alex" />)
    await screen.findByText(banner.title)
    expect(screen.queryByRole('dialog')).toBeNull()
    current.value = account('sam')
    next.rerender(<Home popupUserId="sam" />)
    expect(
      await screen.findByRole('dialog', { name: 'Edited title' })
    ).toBeTruthy()
    next.unmount()

    current.value = account('alex')
    respondWith({ ...popup, id: 'new' })
    render(<Home popupUserId="alex" />)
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
    const home = render(<Home />)
    await screen.findByText(banner.title)
    expect(screen.queryByText(popup.title)).toBeNull()
    home.rerender(<Home popupUserId="alex" />)
    const dialog = await screen.findByRole('dialog')
    expect(dialog.querySelector('video, img')).toBeNull()
    fireEvent.keyDown(
      screen.getByRole('button', { name: 'Close announcement' }),
      { key: 'Escape' }
    )
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
