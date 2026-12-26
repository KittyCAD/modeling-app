import type { AreaContext } from '@src/lib/workspaces/registry/contract'
import type { LayoutLeaf } from '@src/lib/workspaces/layout'

export type PresentationOwners = Map<
  string,
  { areaId: string; independent: boolean }
>

/** A placement keeps its scene even when the original changes type. The
 * visible command target can change independently of that resource lifetime. */
export function planPresentations(
  items: readonly LayoutLeaf[],
  contextFor: (item: LayoutLeaf) => AreaContext,
  previous: PresentationOwners,
  selectedViewId: symbol | undefined
) {
  const nextOwners: PresentationOwners = new Map()
  const shared = new Map<string, string>()
  for (const item of items) {
    const prior = previous.get(item.id)
    if (prior?.areaId === item.areaId && !prior.independent)
      shared.set(item.areaId, item.id)
  }
  const duplicates = new Set<string>()
  const commands = new Map<string, { id: string; selected: boolean }>()
  const targets = new Map<symbol, Map<string, string>>()
  const primary = new Map<symbol, { id: string; priority: number }>()
  for (const item of items) {
    if (item.scope !== 'file') continue
    const context = contextFor(item)
    if (context.scope === 'global' || !context.active) continue
    const view = context.active
    const area = context.editors
      .areaState(view)
      .value.available.find((a) => a.id === item.areaId)
    if (!area) continue
    const prior = previous.get(item.id)
    // A newly inserted placement can claim a vacant shared group. A surviving
    // independent placement must keep its own group, camera and selection.
    if (!shared.has(area.id) && prior?.areaId !== area.id)
      shared.set(area.id, item.id)
    const owner = shared.get(area.id)
    const independent = !!area.independentSurface && item.id !== owner
    nextOwners.set(item.id, { areaId: area.id, independent })
    if (independent) duplicates.add(item.id)
    if (item.collapsed) continue
    // A lock can leave the original placement on a different file.
    // Prefer the selected file for commands, keeping the original on ties.
    const current = commands.get(area.id)
    const selected = view.id === selectedViewId
    if (
      !current ||
      (selected && !current.selected) ||
      (selected === current.selected && item.id === owner)
    )
      commands.set(area.id, { id: item.id, selected })
    // A locked Area can own workspace commands while a duplicate is the
    // only visible target for sibling Areas in another editor group.
    if (area.independentSurface) {
      const group = targets.get(view.id) ?? new Map<string, string>()
      if (!group.has(area.id) || item.id === owner) group.set(area.id, item.id)
      targets.set(view.id, group)
    }
    const priority = area.focusPriority ?? 0
    if (
      !independent &&
      priority > (primary.get(view.id)?.priority ?? -Infinity)
    )
      primary.set(view.id, { id: item.id, priority })
  }
  return {
    nextOwners,
    duplicates,
    targets: new Set(
      Array.from(targets.values()).flatMap((group) => [...group.values()])
    ),
    primary: new Set(Array.from(primary.values(), (item) => item.id)),
    commandOwners: new Set(Array.from(commands.values(), (item) => item.id)),
  }
}
