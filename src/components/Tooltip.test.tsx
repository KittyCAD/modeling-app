import Tooltip from '@src/components/Tooltip'
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => vi.restoreAllMocks())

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

it.each([
  ['right', 4, 32],
  ['right', 368, 208],
  ['left', 4, 32],
  ['left', 368, 208],
] as const)(
  'places a %s tooltip beside the trigger at x=%i',
  (position, x, expected) => {
    const view = render(
      <button type="button">
        Expand
        <Tooltip position={position} keepInViewport>
          Project Files
        </Tooltip>
      </button>
    )
    const trigger = view.getByRole('button')
    const tooltip = view.getByRole('tooltip')
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(400)
    vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(x, 80, 28, 28)
    )
    vi.spyOn(tooltip, 'getBoundingClientRect').mockImplementation(
      () => new DOMRect(parseFloat(tooltip.style.left) || 0, 76, 160, 36)
    )
    fireEvent.mouseEnter(trigger)
    expect(tooltip.style.left).toBe(expected + 'px')
    view.unmount()
  }
)
