import { expect, it } from 'vitest'
import { createGesture } from '@src/lib/dragging/gesture'

const at = (x: number) => ({ x, y: 0, alt: false })
function drag() {
  const events: string[] = []
  const gesture = createGesture(at(0), {
    candidates: ({ x }) =>
      x < 0
        ? []
        : [10, 30].map((position) => ({
            key: String(position),
            value: position,
            distance: Math.abs(x - position),
          })),
    preview: (value) => events.push('preview ' + value),
    commit: (value) => events.push('commit ' + value),
    clear: () => events.push('clear'),
  })
  return { gesture, events }
}
it('uses the release position and commits once after clearing the preview', () => {
  const { gesture, events } = drag()
  gesture.move(at(10))
  gesture.release(at(30))
  gesture.release(at(10))
  gesture.cancel()
  expect(events).toEqual(['preview 10', 'preview 30', 'clear', 'commit 30'])
})
it('never commits the last valid preview when released outside the targets', () => {
  const { gesture, events } = drag()
  gesture.move(at(10))
  gesture.release(at(-10))
  expect(events).toEqual(['preview 10', 'preview undefined', 'clear'])
})
it('stays on the current target through jitter and ignores late input after cancellation', () => {
  const { gesture, events } = drag()
  gesture.move(at(10))
  gesture.move(at(21))
  gesture.move(at(25))
  gesture.cancel()
  gesture.release(at(30))
  expect(events).toEqual(['preview 10', 'preview 10', 'preview 30', 'clear'])
})
it('leaves clicks alone below the movement threshold', () => {
  const { gesture, events } = drag()
  gesture.release(at(4))
  expect(events).toEqual([])
})
