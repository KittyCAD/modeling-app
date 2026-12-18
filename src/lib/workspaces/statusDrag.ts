import {
  prepareDrag,
  type Candidate,
  type Point,
  type Rect,
} from '@src/lib/dragging/gesture'
import {
  placeStatus,
  sides,
  statusKey,
  type Destination,
  type Side,
  type StatusLayout,
  type StatusPlacement,
} from '@src/lib/workspaces/status'

export type StatusDrop = {
  placement: StatusPlacement
  to: Destination
  next: StatusLayout
}

/** Each side has a fixed chip width in Arrange. Project each possible order
 * before the drag so the preview and the committed layout always agree. */
export function statusCandidates(
  layout: StatusLayout,
  placement: StatusPlacement,
  groups: Record<Side, Rect>,
  width: number
) {
  const key = statusKey(placement)
  const positions = sides.map((side) => {
    const box = groups[side]
    const others = layout[side].map(statusKey).filter((id) => id !== key)
    const from = layout[side].findIndex((item) => statusKey(item) === key)
    const actions: Destination[] = others.map((before) => ({ side, before }))
    actions.push({ side })
    const project = prepareDrag({
      actions,
      project(to) {
        const next = placeStatus(layout, placement, to)
        const index = next[side].findIndex((item) => statusKey(item) === key)
        const inset =
          side === 'end'
            ? Math.max(0, box.width - next[side].length * width)
            : 0
        return {
          key: JSON.stringify([side, index]),
          landing: { ...box, x: box.x + inset + index * width, width },
          value: { placement, to, next: index === from ? layout : next },
        }
      },
      distance: (point, { landing }) => {
        // New items target the gap between existing chips. On the right,
        // insertion shifts the other chips left until the group overflows.
        const offset =
          from >= 0
            ? width / 2
            : side === 'end'
              ? Math.min(width, Math.max(0, box.width - others.length * width))
              : 0
        return Math.abs(point.x - landing.x - offset)
      },
    })
    return (point: Point, scroll: number) => {
      if (
        point.y < box.y ||
        point.y > box.y + box.height ||
        point.x < box.x ||
        point.x > box.x + box.width
      )
        return []
      return project({ ...point, x: point.x + scroll })
    }
  })
  return (point: Point, scroll: Record<Side, number>) =>
    positions.flatMap((project, i) => project(point, scroll[sides[i]]))
}

export type StatusTarget = (
  placement: StatusPlacement
) => (point: Point) => Candidate<StatusDrop>[]
