import { isErr } from '@src/lib/trap'
import type {
  EditorsService,
  EditorAreaGroup,
} from '@src/lib/editors/registry/contract'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { areaChoices, workspaceAreas } from '@src/lib/workspaces/matching'
import type {
  ActiveWorkspace,
  createWorkspaceTabs,
} from '@src/lib/workspaces/tabs'
import { isDesktop } from '@src/lib/isDesktop'
import { measureLayout } from '@src/lib/workspaces/geometry'
import {
  emptyId,
  leaves,
  updateLayout,
  type Layout,
  type Arrangement,
} from '@src/lib/workspaces/layout'
import { insertArea, type Edge } from '@src/lib/workspaces/layoutEdits'
import type { AreaContribution } from '@src/lib/workspaces/registry/contract'
import { area } from '@src/lib/workspaces/presets'
import { ClientCommandError } from '@src/lib/zookeeper/clientCommands'

export type Intent = 'explicit' | 'standing' | 'proactive'
export type AvailableArea = Pick<
  AreaContribution,
  'id' | 'label' | 'scope' | 'zookeeper'
> & {
  fileFallback?: { prefix: string; opening: OpenProjectSession }
  canReuse?: (placementId: string) => boolean
}

function matchesPlacement(
  area: AvailableArea,
  item: { areaId: string; id: string }
) {
  return item.areaId === area.id && (area.canReuse?.(item.id) ?? true)
}

/** Workspace commands and Area actions must agree on what this opening can use. */
export function workspaceCommandAreas({
  tabs,
  selection,
  opening,
  group,
  editors,
  areas,
}: {
  tabs: Pick<ReturnType<typeof createWorkspaceTabs>, 'items'>
  selection: ActiveWorkspace
  opening: OpenProjectSession
  group?: EditorAreaGroup
  editors?: EditorsService
  areas: readonly AreaContribution[]
}) {
  if (opening.signal.aborted) return
  const tab = tabs.items.peek().find((item) => item.id === selection.tabId)
  if (!tab || tab.scope === 'global' || tab.opening !== opening) return
  const available =
    tab.file && group ? editors?.areaState(group).peek().available : []
  if (!available) return
  const contributions = workspaceAreas(areas, selection.workspace)
  const { choices } = areaChoices(contributions, tab.scope, available)
  return { tab, areas: contributions, choices }
}

function surface() {
  if (typeof document === 'undefined') return
  const box = document
    .querySelector('[data-layout-surface]')
    ?.getBoundingClientRect()
  // measureLayout copies the rectangle at each split. DOMRect's dimensions
  // are prototype getters, so spreading the browser object drops them.
  if (box?.width && box.height)
    return { x: box.x, y: box.y, width: box.width, height: box.height }
}

export function placementHint(choice: AvailableArea): Edge {
  const hint = choice.zookeeper?.placement
  if (hint) return hint === 'top' ? 'above' : hint === 'bottom' ? 'below' : hint
  return 'right'
}

export function workspaceView() {
  if (typeof window === 'undefined') return
  const bounds = surface()
  const focused = document.activeElement?.closest<HTMLElement>(
    '[data-workspace-placement], [data-rail-id]'
  )
  return {
    device: isDesktop() ? 'desktop' : 'web',
    touch: navigator.maxTouchPoints > 0,
    window: { width: window.innerWidth, height: window.innerHeight },
    canvas: bounds && {
      width: Math.round(bounds.width),
      height: Math.round(bounds.height),
    },
    focusedPlacement:
      focused?.dataset.workspacePlacement ?? focused?.dataset.railId,
  }
}

/** Existing compact Areas may keep their size. Never create or worsen an unusable split. */
export function fitsCanvas(before: Layout, after: Layout) {
  const box = surface()
  const layoutValid = (node: Layout): boolean => {
    if (node.kind === 'area') return true
    const visible = node.children
      .map((child, i) => ({ child, weight: node.sizes[i] }))
      .filter(({ child }) => leaves(child).some((item) => !item.collapsed))
    const total = visible.reduce((sum, item) => sum + item.weight, 0)
    return visible.every(
      ({ child, weight }) =>
        (child.kind === 'area' && child.areaId === emptyId) ||
        (weight >= total * 0.05 && layoutValid(child))
    )
  }
  if (!layoutValid(after)) return false
  if (!box) return true
  const old = measureLayout(before, box)
  const next = measureLayout(after, box)
  return leaves(after).every((item) => {
    if (item.collapsed || item.areaId === emptyId) return true
    const previous = old.get(item.id)
    const bounds = next.get(item.id)
    return (
      !!bounds &&
      bounds.width >= Math.min(160, previous?.width ?? Infinity) &&
      bounds.height >= Math.min(96, previous?.height ?? Infinity)
    )
  })
}

/** Reveal the existing placement or make a single undoable layout edit. */
export function openAndRevealArea(
  arrangement: Arrangement,
  area: AvailableArea,
  position?: { below: string } | { afterColumn: string } | 'rightmost'
) {
  const root = arrangement.get()
  const items = leaves(root)
  const fallback = area.fileFallback
  if (fallback && !items.some((item) => matchesPlacement(area, item))) {
    const unlocked = (item: (typeof items)[number]) =>
      item.scope === 'file' &&
      item.areaId === area.id &&
      !arrangement.fileLocks.get(fallback.opening, item.id, area.id)
    const visibleCount = items.reduce(
      (count, item) => (unlocked(item) && !item.collapsed ? count + 1 : count),
      0
    )
    const spare =
      visibleCount > 0 &&
      items.find(
        (item) =>
          item.id.startsWith(fallback.prefix) &&
          unlocked(item) &&
          (visibleCount > 1 || item.collapsed)
      )
    if (spare) area = { ...area, canReuse: (id) => id === spare.id }
  }
  const sibling =
    position && position !== 'rightmost' && 'below' in position
      ? items.find((item) => item.areaId === position.below && !item.collapsed)
      : undefined
  const column =
    typeof position === 'object' && 'afterColumn' in position
      ? columnFor(root, position.afterColumn)
      : undefined
  const opened =
    (position === 'rightmost' || column) &&
    !items.some((item) => item.areaId === area.id)
      ? appendColumn(root, area, column)
      : openLayout(root, area, sibling?.id, sibling ? 'below' : undefined)
  if (opened instanceof Error) return opened
  const target = leaves(opened).find(
    // A new placement has no file binding until the caller receives its id.
    (item) =>
      !item.collapsed &&
      item.areaId === area.id &&
      (!items.some((previous) => previous.id === item.id) ||
        matchesPlacement(area, item))
  )
  if (!target) return new Error('Could not open ' + area.label)
  if (opened !== root) arrangement.set(opened)
  arrangement.revealPlacement(target.id)
  return target.id
}

// Split beside the whole column, including any Areas stacked above or below it.
function columnFor(root: Layout, areaId: string): Layout | undefined {
  if (root.kind === 'area') return root.areaId === areaId ? root : undefined
  for (const child of root.children) {
    const match = columnFor(child, areaId)
    if (match) return root.direction === 'vertical' ? root : match
  }
}
function appendColumn(
  root: Layout,
  choice: AvailableArea,
  column?: Layout
): Layout | Error {
  const layout = updateLayout(root, column?.id ?? root.id, (node) => ({
    kind: 'split',
    id: crypto.randomUUID(),
    direction: 'horizontal',
    children: [node, area(crypto.randomUUID(), choice.scope, choice.id)],
    sizes: column ? [43, 57] : [70, 30],
  }))
  return fitsCanvas(root, layout)
    ? layout
    : new Error('Make room for ' + choice.label + ' and try again.')
}

export function openLayout(
  root: Layout,
  choice: AvailableArea,
  target?: string,
  edge?: Edge
) {
  const items = leaves(root)
  const visible = items.find((a) => matchesPlacement(choice, a) && !a.collapsed)
  if (visible) return root
  const collapsed = items.find((a) => matchesPlacement(choice, a))
  if (collapsed)
    return updateLayout(root, collapsed.id, () => ({
      ...collapsed,
      collapsed: false,
    }))
  const item = area(
    (choice.fileFallback?.prefix ?? '') + crypto.randomUUID(),
    choice.scope,
    choice.id
  )
  const vacant = items.find(
    (a) => a.areaId === emptyId && (!target || a.id === target)
  )
  if (vacant) {
    const occupied = updateLayout(root, vacant.id, () => item)
    if (fitsCanvas(root, occupied)) return occupied
  }
  const bounds = surface()
  const boxes = bounds && measureLayout(root, bounds)
  function size(id: string) {
    const box = boxes?.get(id)
    return box ? box.width * box.height : 0
  }
  const candidates = items
    .filter(
      (a) =>
        (!target || a.id === target) && !a.collapsed && a.areaId !== emptyId
    )
    .sort((a, b) => size(b.id) - size(a.id))
  if (!candidates.length)
    return new ClientCommandError('Choose a visible target placement.')
  const preferred = placementHint(choice)
  const alternative =
    preferred === 'left' || preferred === 'right' ? 'below' : 'right'
  for (const side of edge ? [edge] : ([preferred, alternative] as const)) {
    for (const candidate of candidates) {
      const proposed = insertArea(root, candidate.id, item, side)
      if (fitsCanvas(root, proposed)) return proposed
    }
  }
  return new ClientCommandError(
    'There is no room for this Area. Choose another Workspace or ask the user how to make space.'
  )
}

type Preferences = { undone: Set<string> }
const decisions = new WeakMap<Arrangement, Map<string, Preferences>>()
export function workspacePreferences(
  active: Arrangement,
  conversation: string
) {
  let conversations = decisions.get(active)
  if (!conversations) {
    conversations = new Map()
    decisions.set(active, conversations)
  }
  let preferences = conversations.get(conversation)
  if (!preferences) {
    preferences = { undone: new Set() }
    conversations.set(conversation, preferences)
  }
  return preferences
}

export function layoutActions(before: Layout, after: Layout) {
  const previous = leaves(before)
  const proposed = leaves(after)
  const actions = new Set<string>()
  for (const item of proposed) {
    const prior = previous.find(
      (a) => a.id === item.id && a.areaId === item.areaId
    )
    if (!prior || (prior.collapsed && !item.collapsed))
      actions.add('open:' + item.areaId)
    else if (!prior.collapsed && item.collapsed)
      actions.add('collapse:' + item.areaId)
  }
  for (const item of previous) {
    if (!proposed.some((a) => a.id === item.id && a.areaId === item.areaId))
      actions.add('close:' + item.areaId)
  }
  if (!actions.size) actions.add('rearrange')
  return [...actions]
}

export function rememberAction(preferences: Preferences, keys: string[]) {
  return (applied: boolean) => {
    for (const key of keys) {
      if (applied) preferences.undone.delete(key)
      else preferences.undone.add(key)
    }
  }
}

// A preset's preferred neighbor may have become too small after resizing.
export function revealEditorArea(
  arrangement: Arrangement,
  choice: AvailableArea,
  opening?: OpenProjectSession,
  pinned?: EditorAreaGroup
) {
  // A locked pane stays on its own file when a problem in another file is revealed.
  const area =
    opening && choice.scope === 'file'
      ? {
          ...choice,
          canReuse: (id: string) =>
            arrangement.fileLocks.get(opening, id, choice.id)?.view === pinned,
        }
      : choice
  const below = arrangement.definition.areas?.[area.id]?.preferBelow
  const stacked = below && openAndRevealArea(arrangement, area, { below })
  const target =
    stacked && !isErr(stacked) ? stacked : openAndRevealArea(arrangement, area)
  // A fixer opened from a locked Area must follow that file, even if the active tab differs.
  if (opening && pinned && choice.scope === 'file' && !isErr(target)) {
    const item = leaves(arrangement.get()).find((item) => item.id === target)
    if (item) arrangement.fileLocks.lock(item, opening, pinned)
  }
  return target
}
