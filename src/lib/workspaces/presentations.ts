import type { EditorAreaMetadata } from '@src/lib/editors/registry/contract'
import type { LayoutLeaf } from '@src/lib/workspaces/layout'

export type PresentationOwners = Map<
  string,
  { areaId: string; independent: boolean }
>

/** A placement keeps its scene even when the original changes type. The
 * visible command target can change independently of that resource lifetime. */
export function planPresentations(
  items: readonly LayoutLeaf[],
  available: readonly Pick<
    EditorAreaMetadata,
    'id' | 'focusPriority' | 'independentSurface'
  >[],
  previous: PresentationOwners
) {
  const nextOwners: PresentationOwners = new Map()
  const shared = new Map<string, string>()
  for (const item of items) {
    const prior = previous.get(item.id)
    if (prior?.areaId === item.areaId && !prior.independent)
      shared.set(item.areaId, item.id)
  }
  const duplicates = new Set<string>()
  const commands = new Map<string, string>()
  let primary: string | undefined
  let priority = -Infinity
  for (const item of items) {
    if (item.scope !== 'file') continue
    const area = available.find((a) => a.id === item.areaId)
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
    if (!commands.has(area.id) || item.id === owner)
      commands.set(area.id, item.id)
    if ((area.focusPriority ?? 0) > priority) {
      primary = item.id
      priority = area.focusPriority ?? 0
    }
  }
  return {
    nextOwners,
    duplicates,
    primary,
    commandOwners: new Set(commands.values()),
  }
}
