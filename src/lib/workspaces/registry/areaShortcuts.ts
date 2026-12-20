import { computed, signal } from '@preact/signals-core'
import { isDesktop } from '@src/lib/isDesktop'
import { platform } from '@src/lib/utils'
import {
  GLOBAL_COMMAND_SCOPES,
  commandsFacet,
} from '@src/registry/contracts/commands'
import {
  findKeymapItemForCommand,
  keymapKeystrokesDisplay,
  keymapService,
  keymapFacet,
  provideKeymapItem,
} from '@src/registry/contracts/keymap'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import { observe, observeService } from '@src/registry/inputs'
import type { AreaKeys, AreaKeyHost } from '@src/lib/workspaces/areaKeys'
import { contribute, factory, provide, service } from 'plankton'

export const areaKeysService = service<AreaKeys>('workspaces.areaKeys')

const id = 'workspaces.toggleArea'
const title = 'Toggle an Area'

// Keymap normalizes Ctrl to mod except on macOS, where mod means Command.
// Windows and Linux browsers reserve Ctrl+L for the address bar.
export function toggleChord(mac: boolean, desktop: boolean) {
  if (mac) return 'ctrl+l'
  return desktop ? 'mod+l' : 'mod+;'
}

const commandId = (areaId: string) => `workspaces.toggleArea.${areaId}`

/** The leader opens the mnemonic overlay. Direct bindings bypass it unless
 * the user must choose between multiple placements of the requested type. */
export const areaShortcuts = factory({
  dependencies: {
    keymap: observeService(keymapService),
    areas: observe(workspaceAreasFacet),
  },
  create({ keymap, areas }) {
    const active = signal<AreaKeyHost | undefined>()
    const chord = toggleChord(platform() === 'macos', isDesktop())
    function shortcut(command: string, fallback?: string[]) {
      const tree = keymap.current.value?.keymap.value
      const keys = tree
        ? findKeymapItemForCommand(tree, command, GLOBAL_COMMAND_SCOPES)
            ?.keystrokes
        : fallback
      return keymapKeystrokesDisplay(keys, platform())
    }
    const controls: AreaKeys = {
      shortcut: computed(() => shortcut(id, [chord])),
      direct: (areaId) => shortcut(commandId(areaId)),
      attach(host) {
        active.value = host
        return () => {
          if (active.peek() === host) active.value = undefined
        }
      },
      suspend: () => keymap.current.peek()?.suspendListening(),
    }
    return {
      items: [
        provide(areaKeysService, controls),
        contribute(commandsFacet, () => {
          const host = active.value
          if (!host) return
          const available = host.types.value
          const toggles = areas.value
            .filter((area) => available.has(area.id))
            .map((area) => ({
              id: commandId(area.id),
              name: commandId(area.id),
              displayName: 'Toggle ' + area.label,
              groupId: 'workspaces',
              description:
                'Collapse or expand ' + area.label + ' in this Workspace.',
              scopes: GLOBAL_COMMAND_SCOPES,
              needsReview: false,
              onSubmit: () => active.peek()?.toggle(area.id),
            }))
          return [
            {
              id,
              name: id,
              displayName: title,
              groupId: 'workspaces',
              description: 'Show keys to collapse or expand an Area.',
              scopes: GLOBAL_COMMAND_SCOPES,
              needsReview: false,
              onSubmit: () => active.peek()?.toggle(),
            },
            ...toggles,
          ]
        }),
        contribute(keymapFacet, () => ({
          source: 'Workspaces',
          bindings: areas.value.map((area) => ({
            id: commandId(area.id),
            command: commandId(area.id),
            title: 'Toggle ' + area.label,
            keystrokes: [],
          })),
        })),
        provideKeymapItem({
          id,
          command: id,
          title,
          source: 'Workspaces',
          keystrokes: [chord],
        }),
      ],
    }
  },
})
