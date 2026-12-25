import type { Layout } from '@src/lib/workspaces/layout'
import type { StatusLayout } from '@src/lib/workspaces/status'

export type WorkspaceSnapshot = { root: Layout; statusBar: StatusLayout }
export type HistoryStep = {
  snapshot: WorkspaceSnapshot
  changed?: (applied: boolean) => void
  navigate?: {
    available: () => boolean
    run: () => boolean | Promise<boolean>
  }
}

// Snapshots are immutable layout trees and plain status data. A reload never
// rehydrates history, so identities are enough on the common path.
function same(a: unknown, b: unknown) {
  return a === b || JSON.stringify(a) === JSON.stringify(b)
}

/** Reverse a change only where the affected placements still match. */
function revertLayout(
  before: Layout,
  after: Layout,
  now: Layout
): Layout | undefined {
  if (same(before, after)) return now
  if (same(now, after)) return before
  if (
    now.kind !== 'split' ||
    after.kind !== 'split' ||
    now.id !== after.id ||
    now.direction !== after.direction
  )
    return
  const children = new Map(now.children.map((child) => [child.id, child]))
  if (before.kind === 'area' || before.id !== after.id) {
    // Opening an Area wrapped the original placement in a new split.
    if (
      !same(now.sizes, after.sizes) ||
      !same(now.frames, after.frames) ||
      !same(
        now.children.map((c) => c.id),
        after.children.map((c) => c.id)
      )
    )
      return
    const original = after.children.find((c) => c.id === before.id)
    const retained = children.get(before.id)
    if (
      original &&
      retained &&
      after.children.every((c) => c === original || same(children.get(c.id), c))
    )
      return revertLayout(before, original, retained)
    return
  }
  const ids = (tree: typeof now) => tree.children.map((child) => child.id)
  const structureChanged =
    !same(ids(before), ids(after)) ||
    !same(before.sizes, after.sizes) ||
    !same(before.frames, after.frames) ||
    before.direction !== after.direction
  if (
    structureChanged &&
    (!same(ids(now), ids(after)) ||
      !same(now.sizes, after.sizes) ||
      !same(now.frames, after.frames))
  )
    return
  const source = structureChanged ? before : now
  const restored: Layout[] = []
  for (const item of source.children) {
    const original = before.children.find((c) => c.id === item.id)
    const applied = after.children.find((c) => c.id === item.id)
    if (!original || !applied) {
      restored.push(item)
      continue
    }
    const current = children.get(item.id)
    if (!current) return
    const next = revertLayout(original, applied, current)
    if (!next) return
    restored.push(next)
  }
  // A later user edit may have removed a changed node, or modified an Area
  // opened by this operation. Never discard that edit by restoring its parent.
  for (const item of after.children) {
    const original = before.children.find((c) => c.id === item.id)
    if (!original && !same(item, children.get(item.id))) return
    if (original && !children.has(item.id) && !same(original, item)) return
  }
  return { ...source, children: restored }
}

export function revertSnapshot(
  before: WorkspaceSnapshot,
  after: WorkspaceSnapshot,
  now: WorkspaceSnapshot
): WorkspaceSnapshot | undefined {
  // With no intervening edit, keep the original placement identities as well
  // as their values. A temporarily collapsed tab may be expanded in both saved trees.
  if (now === after) return before
  const root = revertLayout(before.root, after.root, now.root)
  if (!root) return
  if (same(before.statusBar, after.statusBar))
    return { root, statusBar: now.statusBar }
  if (same(now.statusBar, after.statusBar))
    return { root, statusBar: before.statusBar }
  return
}
