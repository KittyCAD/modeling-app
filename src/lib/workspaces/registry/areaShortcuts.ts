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
  provideKeymapItem,
} from '@src/registry/contracts/keymap'
import { observeService } from '@src/registry/inputs'
import type { AreaKeys } from '@src/lib/workspaces/areaKeys'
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

/** The keymap owns the configurable first chord. The mounted layout assigns the remaining keys. */
export const areaShortcuts = factory({
  dependencies: { keymap: observeService(keymapService) },
  create({ keymap }) {
    const start = signal<(() => void) | undefined>()
    const chord = toggleChord(platform() === 'macos', isDesktop())
    const controls = {
      shortcut: computed(() => {
        const tree = keymap.current.value?.keymap.value
        const keys = tree
          ? findKeymapItemForCommand(tree, id, GLOBAL_COMMAND_SCOPES)
              ?.keystrokes
          : [chord]
        return keymapKeystrokesDisplay(keys, platform())
      }),
      attach(begin: () => void) {
        start.value = begin
        return () => {
          if (start.peek() === begin) start.value = undefined
        }
      },
      suspend: () => keymap.current.peek()?.suspendListening(),
    }
    return {
      items: [
        provide(areaKeysService, controls),
        contribute(commandsFacet, () => {
          if (!start.value) return
          return {
            id,
            name: id,
            displayName: title,
            groupId: 'workspaces',
            description: 'Show keys to collapse or expand an Area.',
            scopes: GLOBAL_COMMAND_SCOPES,
            needsReview: false,
            onSubmit: () => start.peek()?.(),
          }
        }),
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
