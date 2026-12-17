import { computed, signal, type ReadonlySignal } from '@preact/signals-core'
import { DefaultLayoutPaneID as Pane } from '@src/lib/layout/configs/default'
import {
  commandsFacet,
  CODE_EDITOR_NOT_FOCUSED_COMMAND_SCOPE,
} from '@src/registry/contracts/commands'
import {
  findKeymapItemForCommand,
  keymapService,
  provideKeymapItem,
} from '@src/registry/contracts/keymap'
import { observeService } from '@src/registry/inputs'
import { contribute, factory, provide, service } from 'plankton'

const panes = [
  [Pane.Code, 'Code Editor', 'shift+c'],
  [Pane.FeatureTree, 'Feature Tree', 'shift+t'],
  [Pane.Files, 'Project Files', 'shift+f'],
  [Pane.Variables, 'Variables', 'shift+v'],
  [Pane.Logs, 'Logs', 'shift+l'],
  [Pane.Debug, 'Debug', 'shift+d'],
  [Pane.Zookeeper, 'Zookeeper', 'ctrl+t'],
] as const
const scopes = [CODE_EDITOR_NOT_FOCUSED_COMMAND_SCOPE] as const
const commandId = (pane: Pane) => `project.toggle-pane.${pane}`

/** Only a mounted project layout can receive pane commands. */
type PaneHost = {
  toggle: (pane: Pane) => void
  showDebugPanel: boolean
}
export const projectPaneService = service<{
  attach: (host: PaneHost) => () => void
  shortcuts: ReadonlySignal<ReadonlyMap<string, readonly string[]>>
}>('project.panes')

export const projectPaneCommands = factory({
  key: 'project-pane-commands',
  dependencies: { keymap: observeService(keymapService) },
  create: ({ keymap }) => {
    const active = signal<PaneHost | undefined>()
    const shortcuts = computed(() => {
      const tree = keymap.current.value?.keymap.value
      const hints = new Map<string, readonly string[]>()
      if (tree)
        for (const [pane] of panes) {
          const item = findKeymapItemForCommand(tree, commandId(pane), scopes)
          if (item) hints.set(pane, item.keystrokes)
        }
      return hints
    })
    return {
      items: [
        provide(projectPaneService, {
          shortcuts,
          attach(host) {
            active.value = host
            return () => {
              if (active.peek() === host) active.value = undefined
            }
          },
        }),
        ...panes.flatMap(([pane, label, chord]) => {
          const id = commandId(pane)
          const title = `Toggle ${label}`
          return [
            contribute(
              commandsFacet,
              () => {
                const host = active.value
                if (!host || (pane === Pane.Debug && !host.showDebugPanel))
                  return
                return {
                  id,
                  name: id,
                  groupId: 'project.panes',
                  displayName: title,
                  description: `Open or close the ${label} pane.`,
                  scopes,
                  needsReview: false,
                  onSubmit: () => {
                    if (active.peek() === host) host.toggle(pane)
                  },
                }
              },
              { key: id }
            ),
            provideKeymapItem({
              id,
              command: id,
              title,
              source: 'Project panes',
              when: scopes,
              keystrokes: [chord],
            }),
          ]
        }),
      ],
    }
  },
})
