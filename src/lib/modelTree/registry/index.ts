import { computed, effect, signal, untracked } from '@preact/signals-core'
import { contribute, factory } from 'plankton'
import { observe, observeService } from '@src/registry/inputs'
import {
  GLOBAL_COMMAND_SCOPES,
  observations,
  provideCommand,
  provideCommandScope,
} from '@src/registry/contracts/commands'
import {
  findKeymapItemForCommand,
  keymapService,
  provideKeymapItem,
} from '@src/registry/contracts/keymap'
import { projectMenuItemsFacet } from '@src/lib/projectSession/next/projectMenu'
import {
  modelTreeAreas,
  type ModelTreeArea,
} from '@src/lib/modelTree/registry/contract'

const scope = 'model-tree.focused'
const toggle = 'model-tree.toggle'
export const areaCommand = (id: string) => 'model-tree.toggle.' + id

export interface TreeTarget {
  root: HTMLElement
  focus: () => void
  collapse: () => void
  toggleArea: (id: string) => void
}

function binding(
  id: string,
  title: string,
  key: string,
  run: () => void,
  enabled: () => boolean
) {
  const scopes = id === toggle ? GLOBAL_COMMAND_SCOPES : ([scope] as const)
  return [
    provideCommand({
      id,
      name: id,
      displayName: title,
      description: title,
      groupId: 'model-tree',
      needsReview: false,
      scopes,
      get disabled() {
        return !enabled()
      },
      onSubmit: run,
    }),
    provideKeymapItem({
      id,
      command: id,
      title,
      source: 'Model tree',
      when: scopes,
      keystrokes: [key],
    }),
  ]
}

/** The registry owns shortcut routing, never the tab's model or execution. */
export const modelTree = factory({
  dependencies: {
    areas: observe(modelTreeAreas),
    commands: observations,
    keymap: observeService(keymapService),
  },
  create: ({ areas, commands, keymap }) => {
    const mounted = signal<readonly TreeTarget[]>([])
    const focused = signal<TreeTarget | undefined>(undefined)
    // DOM focus and viewport visibility can change without a mount.
    function target() {
      const views = mounted.peek()
      return (
        focused.peek() ??
        views.find((t) =>
          t.root.parentElement?.contains(document.activeElement)
        ) ??
        views.find((t) => t.root.getClientRects().length > 0) ??
        views[0]
      )
    }
    const hints = computed(() => {
      const service = keymap.current.value
      const keys = (id: string) =>
        service &&
        findKeymapItemForCommand(
          service.keymap.value,
          id,
          [...GLOBAL_COMMAND_SCOPES, scope],
          commands.commandScopesFacet.value
        )?.keystrokes
      return {
        toggle: keys(toggle),
        areas: new Map(areas.value.map((a) => [a.id, keys(areaCommand(a.id))])),
      }
    })
    return {
      exports: {
        areas,
        hints,
        focused,
        attach(view: TreeTarget) {
          mounted.value = [view, ...mounted.peek()]
          return () => {
            if (focused.peek() === view) focused.value = undefined
            mounted.value = mounted.peek().filter((t) => t !== view)
          }
        },
      },
      items: [
        provideCommandScope({
          id: scope,
          displayName: 'Model tree focused',
          priority: 1300,
          userEditable: false,
        }),
        binding(
          toggle,
          'Toggle model tree',
          'shift+t',
          () => {
            if (focused.peek()) focused.peek()?.collapse()
            else target()?.focus()
          },
          () => mounted.value.length > 0
        ),
        contribute(projectMenuItemsFacet, () => ({
          id: toggle,
          group: 'navigation' as const,
          Component: () => null,
          isVisible: () => false,
          native: {
            label: 'View.Panes.Feature tree' as const,
            run: () => {
              target()?.focus()
              return undefined
            },
          },
        })),
      ],
      start: () =>
        effect(() => {
          const service = commands.commandScopeService.current.value
          if (!service || !focused.value) return
          untracked(() => service.applyScope(scope))
          return () => untracked(() => service.removeScope(scope))
        }),
    }
  },
})

/** Register an area and its focus-scoped command together. */
export function contributeModelTreeArea(area: ModelTreeArea) {
  return factory({
    key: 'model-tree.area.' + area.id,
    dependencies: { tree: modelTree },
    create: ({ tree }) => ({
      exports: area,
      items: [
        contribute(modelTreeAreas, () => area, { key: area.id }),
        binding(
          areaCommand(area.id),
          'Toggle ' + area.title,
          area.shortcut,
          () => tree.focused.peek()?.toggleArea(area.id),
          () => !!tree.focused.value
        ),
      ],
    }),
  })
}
export default modelTree
