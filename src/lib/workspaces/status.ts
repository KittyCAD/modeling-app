import * as Schema from 'effect/Schema'
import type { Layout, LayoutLeaf } from '@src/lib/workspaces/layout'
import type { Point } from '@src/lib/dragging/gesture'
import { Scope } from '@src/lib/workspaces/scope'

const id = Schema.NonEmptyTrimmedString
const placement = Schema.Union(
  Schema.Struct({ kind: Schema.Literal('item'), itemId: id }),
  Schema.Struct({
    kind: Schema.Literal('launcher'),
    companionId: id,
    areaType: id,
  }),
  Schema.Struct({
    kind: Schema.Literal('area'),
    companionId: id,
    areaType: id,
    placementId: id,
    scope: Scope,
  })
)
export type StatusPlacement = typeof placement.Type
export type Side = 'start' | 'end'
export const sides = ['start', 'end'] as const
export function statusKey(p: StatusPlacement) {
  return p.kind === 'item'
    ? JSON.stringify(['item', p.itemId])
    : JSON.stringify([
        p.kind,
        p.areaType,
        p.companionId,
        p.kind === 'area' ? p.placementId : null,
      ])
}
export const statusSchema = Schema.Struct({
  start: Schema.Array(placement),
  end: Schema.Array(placement),
  hidden: Schema.Array(id),
}).pipe(
  Schema.filter((bar) => {
    const keys = [
      ...bar.start,
      ...bar.end,
      ...bar.hidden.map((itemId) => ({ kind: 'item' as const, itemId })),
    ].map(statusKey)
    return new Set(keys).size === keys.length
  })
)
export type StatusLayout = typeof statusSchema.Type
export const emptyStatus: StatusLayout = { start: [], end: [], hidden: [] }

export function linked(item: LayoutLeaf, companionId: string): StatusPlacement {
  return {
    kind: 'area',
    placementId: item.id,
    areaType: item.areaId,
    scope: item.scope,
    companionId,
  }
}

/** Resolve against the tree, independently of which extensions are installed. */
export function pruneStatus(bar: StatusLayout, root: Layout): StatusLayout {
  const placements = new Map<string, LayoutLeaf>()
  function visit(node: Layout) {
    if (node.kind === 'area') placements.set(node.id, node)
    else node.children.forEach(visit)
  }
  visit(root)
  const keep = (p: StatusPlacement) => {
    if (p.kind !== 'area') return true
    const leaf = placements.get(p.placementId)
    return leaf?.areaId === p.areaType && leaf.scope === p.scope
  }
  return { ...bar, start: bar.start.filter(keep), end: bar.end.filter(keep) }
}

/** Unconfigured contributions keep their default side until explicitly moved or hidden. */
export function populate(
  bar: StatusLayout,
  start: readonly string[],
  end: readonly string[]
): StatusLayout {
  const known = new Set(bar.hidden)
  for (const p of [...bar.start, ...bar.end])
    if (p.kind === 'item') known.add(p.itemId)
  const fill = (side: Side, ids: readonly string[]) => {
    const entries = [...bar[side]]
    for (const itemId of ids)
      if (!known.has(itemId)) {
        entries.push({ kind: 'item', itemId })
        known.add(itemId)
      }
    return entries
  }
  return { ...bar, start: fill('start', start), end: fill('end', end) }
}
export type Destination = { side: Side; before?: string }
export function placeStatus(
  bar: StatusLayout,
  p: StatusPlacement,
  to?: Destination
): StatusLayout {
  const key = statusKey(p)
  const other = (item: StatusPlacement) => statusKey(item) !== key
  const next = {
    start: bar.start.filter(other),
    end: bar.end.filter(other),
    hidden: bar.hidden.filter((id) => p.kind !== 'item' || p.itemId !== id),
  }
  if (!to) {
    if (p.kind === 'item') next.hidden.push(p.itemId)
    return next
  }
  if (to.before === key) return bar
  const group = next[to.side]
  const index = group.findIndex((item) => statusKey(item) === to.before)
  group.splice(index < 0 ? group.length : index, 0, p)
  return next
}

export function statusDestination(
  point: Point,
  bar: HTMLElement
): Destination | undefined {
  const bounds = bar.getBoundingClientRect()
  if (
    point.y < bounds.top ||
    point.y > bounds.bottom ||
    point.x < bounds.left ||
    point.x > bounds.right
  )
    return
  const side = point.x < bounds.left + bounds.width / 2 ? 'start' : 'end'
  for (const el of bar.querySelectorAll<HTMLElement>('[data-status-key]')) {
    const box = el.getBoundingClientRect()
    if (point.x >= box.left && point.x <= box.right) {
      const group = el.dataset.side === 'start' ? 'start' : 'end'
      return {
        side: group,
        before:
          point.x < box.left + box.width / 2
            ? el.dataset.statusKey
            : (el.nextElementSibling?.getAttribute('data-status-key') ??
              undefined),
      }
    }
  }
  return {
    side,
    before:
      side === 'end'
        ? bar.querySelector<HTMLElement>('[data-side=end]')?.dataset.statusKey
        : undefined,
  }
}
