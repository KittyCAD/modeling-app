import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { StatusBar } from '@src/components/StatusBar/StatusBar'
import { useInternetStatusItem } from '@src/components/InternetStatusIndicator'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})
function InternetBar() {
  return <StatusBar globalItems={[useInternetStatusItem()]} localItems={[]} />
}
it('shows browser availability without an engine and follows online/offline events', () => {
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
  const view = render(
    <MemoryRouter>
      <InternetBar />
    </MemoryRouter>
  )
  fireEvent.click(screen.getByRole('button', { name: /Internet \(Online\)$/ }))
  expect(screen.getByText('Internet: Online')).toBeTruthy()
  expect(screen.queryByText('Ping')).toBeNull()
  online.mockReturnValue(false)
  fireEvent(window, new Event('offline'))
  expect(
    screen.getByRole('button', { name: /Internet \(Offline\)$/ })
  ).toBeTruthy()
  online.mockReturnValue(true)
  fireEvent(window, new Event('online'))
  expect(
    screen.getByRole('button', { name: /Internet \(Online\)$/ })
  ).toBeTruthy()
  view.unmount()
})

it('starts offline when the browser already has no network connection', () => {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  render(
    <MemoryRouter>
      <InternetBar />
    </MemoryRouter>
  )
  expect(
    screen.getByRole('button', { name: /Internet \(Offline\)$/ })
  ).toBeTruthy()
})
