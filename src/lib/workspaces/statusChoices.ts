import type { StatusBarItemType } from '@src/lib/statusBar/statusBarTypes'
import type { AreaContribution } from '@src/lib/workspaces/registry/contract'
import { leaves, type Layout } from '@src/lib/workspaces/layout'
import {
  companionsFor,
  type Presentation,
  type Companion,
} from '@src/lib/workspaces/registry/companions'
import {
  linked,
  statusKey,
  type StatusPlacement,
} from '@src/lib/workspaces/status'

type Choice = {
  placement: StatusPlacement
  label: string
  icon: Presentation['icon']
}

export function statusChoices(
  items: ReadonlyMap<string, StatusBarItemType>,
  areas: readonly AreaContribution[],
  companions: readonly Companion[],
  root: Layout
) {
  const choicesByKey = new Map<string, Choice>()

  function add(
    placement: StatusPlacement,
    label: string,
    icon?: Presentation['icon']
  ) {
    choicesByKey.set(statusKey(placement), {
      placement,
      label,
      icon:
        icon ??
        (placement.kind === 'item'
          ? undefined
          : areas.find((a) => a.id === placement.areaType)?.icon) ??
        'sixDots',
    })
  }
  for (const [itemId, item] of items)
    add(
      { kind: 'item', itemId },
      item.arrangement?.label ??
        ('label' in item && item.label
          ? item.label
          : itemId.split(':').pop()?.replaceAll(/[-_]/g, ' ') || 'Status item'),
      item.arrangement?.icon ?? ('icon' in item ? item.icon : undefined)
    )
  for (const c of companions)
    if (c.scope === 'global' && c.launcher)
      add(
        { kind: 'launcher', areaType: c.areaType, companionId: c.id },
        c.label + ' tray'
      )
  const nameForArea = (type: string) =>
    areas.find((a) => a.id === type)?.label ?? type
  const nodes = leaves(root)
  for (const [index, leaf] of nodes.entries()) {
    const duplicate = nodes.some(
      (n) => n.id !== leaf.id && n.areaId === leaf.areaId
    )
    for (const c of companionsFor(companions, leaf))
      add(
        linked(leaf, c.id),
        (c.label === nameForArea(leaf.areaId)
          ? c.label + ' Area'
          : c.label + ' · ' + nameForArea(leaf.areaId)) +
          (duplicate ? ' #' + (index + 1) : '')
      )
  }

  return { choicesByKey, nameForArea }
}
