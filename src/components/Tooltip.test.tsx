import Tooltip from '@src/components/Tooltip'
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('opens from its trigger, dismisses on mouse leave and activation, and releases listeners', () => {
  const show = vi.spyOn(HTMLElement.prototype, 'showPopover').mockClear()
  const hide = vi.spyOn(HTMLElement.prototype, 'hidePopover').mockClear()
  const mounted = render(
    <button type="button">
      Start sketch
      <Tooltip>Choose a plane</Tooltip>
    </button>
  )
  const trigger = screen.getByRole('button', { name: /Start sketch/ })
  const tooltip = screen.getByRole('tooltip')

  fireEvent.mouseEnter(trigger)
  expect(show).toHaveBeenCalledWith({ source: trigger })
  expect(show.mock.contexts[0]).toBe(tooltip)
  fireEvent.mouseLeave(trigger)
  expect(hide).toHaveBeenCalledTimes(1)
  fireEvent.focus(trigger)
  expect(show).toHaveBeenCalledTimes(2)
  fireEvent.click(trigger)
  expect(hide).toHaveBeenCalledTimes(2)
  expect(hide.mock.contexts[1]).toBe(tooltip)

  mounted.unmount()
  fireEvent.mouseEnter(trigger)
  fireEvent.click(trigger)
  expect(show).toHaveBeenCalledTimes(2)
  expect(hide).toHaveBeenCalledTimes(2)
})

it('waits for sustained hover and cancels when leaving or pressing the trigger', () => {
  vi.useFakeTimers()
  const show = vi.spyOn(HTMLElement.prototype, 'showPopover').mockClear()
  const { unmount } = render(
    <button type="button" aria-label="Restore Logs">
      <Tooltip hoverOnly hoverDelay={1000}>
        Logs
      </Tooltip>
    </button>
  )
  const trigger = screen.getByRole('button', { name: 'Restore Logs' })

  fireEvent.mouseEnter(trigger)
  vi.advanceTimersByTime(999)
  expect(show).not.toHaveBeenCalled()
  fireEvent.mouseLeave(trigger)
  vi.advanceTimersByTime(1)
  expect(show).not.toHaveBeenCalled()

  fireEvent.mouseEnter(trigger)
  fireEvent.pointerDown(trigger)
  fireEvent.focus(trigger)
  vi.advanceTimersByTime(1000)
  expect(show).not.toHaveBeenCalled()

  fireEvent.mouseEnter(trigger)
  vi.advanceTimersByTime(999)
  expect(show).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(show).toHaveBeenCalledExactlyOnceWith({ source: trigger })

  fireEvent.mouseLeave(trigger)
  fireEvent.mouseEnter(trigger)
  unmount()
  vi.advanceTimersByTime(1000)
  expect(show).toHaveBeenCalledTimes(1)
})
