import { signal, type ReadonlySignal } from '@preact/signals-core'
import { factory, provide, service } from 'plankton'
import {
  leaves,
  revealArea,
  updateLayout,
  type Arrangement,
  type Layout,
} from '@src/lib/workspaces/layout'

type AreaTarget = { id: string; scope: 'global' | 'project' | 'file' }

export function dockArea(
  root: Layout,
  area: AreaTarget,
  collapsed = false
): Layout {
  return {
    kind: 'split',
    id: crypto.randomUUID(),
    direction: 'horizontal',
    sizes: [70, 30],
    children: [
      root,
      {
        kind: 'area',
        id: crypto.randomUUID(),
        areaId: area.id,
        scope: area.scope,
        collapsed,
      },
    ],
  }
}

/** The active Workspace owns placement. Features can reveal an Area without
 * keeping a reference to its component or to another Tab's arrangement. */
export const workspaceVisibilityService = service<{
  readonly active: ReadonlySignal<Arrangement | undefined>
  attach(arrangement: Arrangement): () => void
  isOpen(areaId: string): boolean
  setOpen(area: AreaTarget, open: boolean): void
}>('workspaces.visibility')

export const workspaceVisibility = factory({
  key: 'workspaces.visibility',
  create() {
    const active = signal<Arrangement>()
    const visibility = {
      active,
      attach(arrangement: Arrangement) {
        active.value = arrangement
        return () => {
          if (active.peek() === arrangement) active.value = undefined
        }
      },
      isOpen(areaId: string) {
        const arrangement = active.value
        return (
          !!arrangement &&
          leaves(arrangement.get()).some(
            (area) => area.areaId === areaId && !area.collapsed
          )
        )
      },
      setOpen(area: AreaTarget, open: boolean) {
        const arrangement = active.peek()
        if (!arrangement) return
        const { id: areaId } = area
        const root = arrangement.get()
        const target = leaves(root).find(
          (area) => area.areaId === areaId && !area.collapsed
        )
        if (target && !open) {
          arrangement.set(
            updateLayout(root, target.id, () => ({
              ...target,
              collapsed: true,
            }))
          )
        } else if (open && !target) {
          const next = revealArea(root, areaId)
          arrangement.set(next === root ? dockArea(root, area) : next)
        }
      },
    }
    return {
      exports: visibility,
      items: [provide(workspaceVisibilityService, visibility)],
    }
  },
})
