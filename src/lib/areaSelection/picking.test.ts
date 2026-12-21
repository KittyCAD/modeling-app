import { expect, it, vi } from 'vitest'
import { createSelectionQueries } from '@src/lib/areaSelection/picking'
import { attachSelectionBox } from '@src/lib/areaSelection/gesture'

it('deduplicates hits and rejects out-of-order and cancelled results', async () => {
  const queries = createSelectionQueries<string>((id) => id)
  const commit = vi.fn()
  const first = Promise.withResolvers<string[]>()
  const run = () => queries.run({ kind: 'all' }, () => first.promise, commit)
  const pending = run()
  await queries.run({ kind: 'all' }, async () => ['a', 'a', 'b'], commit)
  const cancelled = run()
  queries.cancel()
  first.resolve(['old'])
  await Promise.all([pending, cancelled])
  expect(commit.mock.calls).toEqual([[['a', 'b']]])
})

it('leaves clicks alone and routes directional boxes only to the pressed viewport', () => {
  const canvas = document.createElement('canvas')
  canvas.getBoundingClientRect = () => new DOMRect(20, 10, 100, 200)
  const commit = vi.fn()
  const gesture = attachSelectionBox(canvas, {
    begin: () => commit,
    cameraMoved: () => false,
    cancel: vi.fn(),
  })
  const event = (x: number, id = 1) =>
    new PointerEvent('pointerdown', {
      clientX: x,
      clientY: 60,
      pointerId: id,
      shiftKey: true,
    })
  try {
    canvas.dispatchEvent(event(40))
    expect(gesture.up(event(42))).toBe(false)
    for (const [start, end, mode] of [
      [40, 100, 'contained'],
      [100, 40, 'crossing'],
    ] as const) {
      canvas.dispatchEvent(event(start))
      expect(gesture.up(event(end, 2))).toBe(false)
      expect(gesture.up(event(end))).toBe(true)
      expect(commit).toHaveBeenLastCalledWith(
        expect.objectContaining({ mode, left: 0.2, right: 0.8 }),
        true
      )
    }
    canvas.dispatchEvent(event(40))
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(gesture.up(event(100))).toBe(true)
    expect(commit).toHaveBeenCalledTimes(2)
  } finally {
    gesture.dispose()
  }
})
