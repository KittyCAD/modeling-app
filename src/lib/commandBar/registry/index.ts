import { commandBarPreferences } from '@src/lib/commandBar/registry/preferences'
import { settingsFacet } from '@src/lib/settings/registry/contract'
import { launchFacet } from '@src/lib/navigation/registry/launch'
import { commandLaunch } from '@src/lib/commandBar/registry/launch'
import { CommandBarOpenButton } from '@src/lib/commandBar/CommandBarOpenButton'
import { useSignals } from '@preact/signals-react/runtime'
import {
  COMMAND_PALETTE_HOTKEY,
  COMMAND_PALETTE_OPEN_COMMAND_ID,
} from '@src/components/CommandBar/constants'
import { commandSystemService } from '@src/registry/contracts/commands'
import {
  findKeymapItemForCommand,
  keymapScopesFacet,
  keymapService,
} from '@src/registry/contracts/keymap'
import { observe, observeService } from '@src/registry/inputs'
import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import { createZdsPlugin } from '@src/lib/settings/registry/createZdsPlugin'
import { contribute, factory } from 'plankton'
import { createElement } from 'react'

const commandBarHeaderItem = factory({
  dependencies: {
    commands: observeService(commandSystemService),
    keymap: observeService(keymapService),
    scopes: observe(keymapScopesFacet),
  },
  create: ({ commands, keymap, scopes }) => {
    function CommandBarHeaderItem() {
      useSignals()
      const service = commands.current.value
      if (!service) return null
      const shortcuts = keymap.current.value
      return createElement(CommandBarOpenButton, {
        open: () => service.send({ type: 'Open' }),
        keystrokes: shortcuts
          ? findKeymapItemForCommand(
              shortcuts.keymap.value,
              COMMAND_PALETTE_OPEN_COMMAND_ID,
              shortcuts.getCurrentScopes(),
              scopes.value
            )?.keystrokes
          : [COMMAND_PALETTE_HOTKEY],
      })
    }
    return {
      items: [
        contribute(appHeaderEndItemsFacet, () => ({
          id: 'command-bar.open',
          order: 10,
          Component: CommandBarHeaderItem,
        })),
      ],
    }
  },
})
const commandBar = createZdsPlugin({
  id: 'command-bar',
  title: 'Command bar',
  description: 'Command bar controls.',
  items: [commandBarHeaderItem, contribute(launchFacet, () => commandLaunch)],
  defaultSetting: 'core',
  settingsCategories: ['commandBar'],
})
export default [
  contribute(settingsFacet, () => commandBarPreferences),
  commandBar,
]
