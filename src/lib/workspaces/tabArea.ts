import { signal, type Signal } from '@preact/signals-core'
import {
  leaves,
  updateLayout,
  type Arrangement,
  type Layout,
  type LayoutLeaf,
} from '@src/lib/workspaces/layout'
import { removeArea } from '@src/lib/workspaces/layoutEdits'

type TabArea = {
  item: LayoutLeaf
  split?: { id: string; sizes: readonly number[] }
}

// The tab owns the view. Neither the saved arrangement nor its history owns it.
const views = new WeakMap<Arrangement, Signal<TabArea | undefined>>()

function viewFor(tab: Arrangement) {
  let view = views.get(tab)
  if (!view) {
    view = signal<TabArea>()
    views.set(tab, view)
  }
  return view
}

function matchesRoot(current: TabArea, root: Layout) {
  const items = leaves(root)
  return current.split
    ? !items.some((a) => a.areaId === current.item.areaId)
    : items.some(
        (a) =>
          a.id === current.item.id &&
          a.areaId === current.item.areaId &&
          a.collapsed
      )
}

export function currentTabArea(tab: Arrangement) {
  const current = views.get(tab)?.peek()
  return current && matchesRoot(current, tab.get()) ? current.item : undefined
}

export function showTabArea(tab: Arrangement, item: LayoutLeaf) {
  const view = viewFor(tab)
  const split = item.collapsed
    ? undefined
    : { id: crypto.randomUUID(), sizes: [70, 30] }
  view.value = { item: { ...item, collapsed: false }, split }
}

export function tabAreaView(
  tab: Arrangement | undefined,
  root: Layout,
  save: (next: Layout) => void
) {
  const view = tab && viewFor(tab)
  const current = view?.value
  if (!view || !current || tab?.arranging.value || !matchesRoot(current, root))
    return { layout: root, update: save }
  const { item, split } = current
  const original = leaves(root).find((a) => a.id === item.id)
  const layout: Layout = split
    ? {
        ...split,
        kind: 'split',
        direction: 'horizontal',
        children: [root, item],
      }
    : updateLayout(root, item.id, () => item)
  const update = (next: Layout) => {
    const changed = leaves(next).find((a) => a.id === item.id)
    if (
      !changed ||
      changed.collapsed ||
      (!split && changed.areaId !== item.areaId)
    )
      view.value = undefined
    if (split) {
      if (
        next.kind === 'split' &&
        next.id === split.id &&
        next.children[1]?.id === item.id &&
        next.children.length === 2
      ) {
        if (changed && view.peek())
          view.value = { item: changed, split: { ...split, sizes: next.sizes } }
        if (next.children[0] !== root) save(next.children[0])
        return
      }
      save(removeArea(next, item.id))
    } else if (original && changed === item) {
      save(updateLayout(next, item.id, () => original))
    } else if (!changed?.collapsed) save(next)
  }
  return { layout, update }
}
