import { Announcements } from '@src/components/Announcements'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@src/lib/isDesktop', () => ({ isDesktop: () => false }))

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
  it('keeps banners separate and plays popup videos on demand without taking focus', async () => {
    const input = render(<input />).getByRole('textbox')
    input.focus()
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
    render(<Announcements popupUserId="alex" />)

    const dialog = within(
      await screen.findByRole('dialog', { name: popup.title })
    )
    expect(document.activeElement).toBe(input)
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
    next.rerender(<Announcements popupUserId="sam" />)
    expect(screen.getByRole('dialog', { name: 'Edited title' })).toBeTruthy()
    next.unmount()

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
    const dialog = screen.getByRole('dialog')
    expect(dialog.querySelector('video, img')).toBeNull()
    fireEvent.keyDown(
      screen.getByRole('button', { name: 'Close announcement' }),
      { key: 'Escape' }
    )
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
