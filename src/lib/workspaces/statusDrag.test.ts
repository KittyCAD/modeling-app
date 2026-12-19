import { expect, it } from 'vitest'
import { closest } from '@src/lib/dragging/gesture'
import { statusCandidates } from '@src/lib/workspaces/statusDrag'
import { emptyStatus, type StatusPlacement } from '@src/lib/workspaces/status'

const item = (itemId: string): StatusPlacement => ({ kind: 'item', itemId })
const a = item('a'),
  b = item('b'),
  c = item('c')
const groups = {
  start: { x: 0, y: 80, width: 200, height: 30 },
  end: { x: 300, y: 80, width: 200, height: 30 },
}
const point = (x: number) => ({ x, y: 90, alt: false })
const origin = { start: 0, end: 0 }

it('projects both sides without changing the bar and leaves the center button out of the drop region', () => {
  const layout = { ...emptyStatus, start: [a, b], end: [c] }
  const options = statusCandidates(layout, a, groups, 100)
  expect(closest(options(point(50), origin))?.value.next).toBe(layout)
  expect(closest(options(point(150), origin))?.value.next.start).toEqual([b, a])
  expect(options(point(250), origin)).toEqual([])
  expect(closest(options(point(350), origin))?.value.next).toEqual({
    ...emptyStatus,
    start: [b],
    end: [a, c],
  })
  expect(closest(options(point(490), origin))?.value.next.end).toEqual([c, a])
  expect(layout.start).toEqual([a, b])
})

it('uses the current scroll offset to reach later gaps without moving the opposite group', () => {
  const options = statusCandidates(
    { ...emptyStatus, start: [a, b, c], hidden: ['new'] },
    item('new'),
    groups,
    100
  )
  expect(closest(options(point(199), origin))?.value.next.start).toEqual([
    a,
    b,
    item('new'),
    c,
  ])
  expect(
    closest(options(point(199), { start: 100, end: 0 }))?.value.next
  ).toEqual({ ...emptyStatus, start: [a, b, c, item('new')] })
  expect(
    closest(options(point(301), { start: 100, end: 0 }))?.value.next.end
  ).toEqual([item('new')])
})
