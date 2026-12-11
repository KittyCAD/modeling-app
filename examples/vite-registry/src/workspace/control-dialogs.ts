import { mountPalette } from '../commands/palette.ts'
import { contribute, factory } from '../core/architecture.ts'
import type { createRegistry } from '../core/registry.ts'
import { mountKeymap } from '../keymap/keymap.ts'
import { mountSettings } from '../settings/panel.ts'
import type { createSettings } from '../settings/settings.ts'
import { workspace } from './contract.ts'
import './control-dialogs.css'

interface OpenControls {
  togglePalette: () => void
  openSettings: () => void
}

export function createControlCommands({ togglePalette, openSettings }: OpenControls) {
  return factory({
    create: () => ({
      exports: undefined,
      items: [
        contribute(workspace.header, {
          id: 'command-palette', label: 'Commands', action: togglePalette, order: 15,
        }),
        contribute(workspace.header, {
          id: 'settings', label: 'Settings', action: openSettings, order: 20,
        }),
        contribute(workspace.commands, {
          id: 'workspace.settings', title: 'Open settings', keywords: ['preferences'], run: openSettings,
        }),
        contribute(workspace.commands, {
          id: 'workspace.commands', title: 'Toggle command palette', hidden: true, run: togglePalette,
        }),
        contribute(workspace.keybindings, {
          command: 'workspace.commands', chord: 'mod+k', allowInEditable: true,
        }),
        contribute(workspace.keybindings, {
          command: 'workspace.settings', chord: 'mod+,', allowInEditable: true,
        }),
      ],
    }),
  })
}

export function mountControlDialogs(
  host: HTMLElement,
  notice: HTMLElement,
  registry: ReturnType<typeof createRegistry>,
  settings: ReturnType<typeof createSettings>,
) {
  let mounted = true
  const commands = registry.observe(workspace.commands)
  const bindings = registry.observe(workspace.keybindings)
  const mac = /Mac|iPhone|iPad/.test(navigator.platform)

  function run(id: string) {
    const command = commands.peek().get(id)
    if (!command || command.disabled) return
    notice.hidden = true
    void (async () => {
      try {
        await command.run()
      } catch (error) {
        if (mounted) {
          notice.textContent = error instanceof Error ? error.message : String(error)
          notice.hidden = false
        }
      }
    })()
  }

  const palette = mountPalette(host, commands, bindings, run, mac)
  const panel = mountSettings(host, registry.observe(workspace.settings), settings)
  const stopKeymap = mountKeymap(
    () => bindings.peek(),
    (id) => {
      const command = commands.peek().get(id)
      return !!command && !command.disabled
    },
    run,
    mac,
  )

  return {
    togglePalette() {
      panel.close()
      palette.toggle()
    },
    openSettings() {
      palette.close()
      panel.open()
    },
    dispose() {
      mounted = false
      stopKeymap()
      panel.dispose()
      palette.dispose()
    },
  }
}
