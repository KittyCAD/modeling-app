import { signal } from '@preact/signals-core'
import { factory, provide, service } from 'plankton'
import {
  leaves,
  revealArea,
  updateLayout,
  type Arrangement,
} from '@src/lib/workspaces/layout'

type AreaTarget = { id: string; scope: 'global' | 'project' | 'file' }

/** The active Workspace owns placement. Features can reveal an Area without
 * keeping a reference to its component or to another Tab's arrangement. */
export const workspaceVisibilityService = service<{
  attached: () => boolean
  attach(arrangement: Arrangement): () => void
  isOpen(areaId: string): boolean
  setOpen(area: AreaTarget, open: boolean): void
}>('workspaces.visibility')

export const workspaceVisibility = factory({
  key: 'workspaces.visibility',
  create() {
    const active = signal<Arrangement>()
    const visibility = {
      attached: () => !!active.value,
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
        const { id: areaId, scope } = area
        const root = arrangement.get()
        const visible = leaves(root).filter(
          (area) => area.areaId === areaId && !area.collapsed
        )
        if (!open && visible.length) {
          arrangement.set(
            visible.reduce(
              (layout, placement) =>
                updateLayout(layout, placement.id, () => ({
                  ...placement,
                  collapsed: true,
                })),
              root
            )
          )
        } else if (open && !visible.length) {
          const next = revealArea(root, areaId)
          if (next !== root) {
            arrangement.set(next)
          } else {
            // A user can replace the destination Area while keeping its launcher.
            arrangement.set({
              kind: 'split',
              id: crypto.randomUUID(),
              direction: 'horizontal',
              sizes: [70, 30],
              children: [
                root,
                {
                  kind: 'area',
                  id: crypto.randomUUID(),
                  areaId,
                  scope,
                  collapsed: false,
                },
              ],
            })
          }
        }
      },
    }
    return {
      exports: visibility,
      items: [provide(workspaceVisibilityService, visibility)],
    }
  },
})
