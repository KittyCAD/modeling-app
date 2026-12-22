import { effect, signal } from '@preact/signals-core'
import type { NativeMenuPlacement } from '@src/lib/nativeMenus/registry/contract'
import type { NativeItem } from '@src/lib/nativeMenus/items'
import {
  commandKey,
  getEffectiveCommandScopeSet,
  isCommandAvailable,
  type CommandScope,
  type CommandSystemService,
} from '@src/registry/contracts/commands'
import { reportRejection } from '@src/lib/trap'
import { disabled } from '@src/lib/commands/disabled'

interface MenuBridge {
  setCommandMenu: (items: NativeItem[]) => Promise<void>
  onMenuCommand: (run: (id: string) => void) => () => void
}

/** Resolve again on click. Electron can deliver a click from a menu built
 * before a tab switch or after a command provider was removed. */
export function bindMenu(
  bridge: MenuBridge,
  service: CommandSystemService,
  placements: () => readonly NativeMenuPlacement[],
  active: () => readonly string[],
  scopes: () => readonly CommandScope[]
) {
  const { actor } = service
  const revision = signal(0)
  const subscription = actor.subscribe(() => revision.value++)
  function resolve() {
    const snapshot = actor.getSnapshot()
    const available = getEffectiveCommandScopeSet(active(), scopes())
    const commands = new Map(
      snapshot.context.commands.map((c) => [commandKey(c), c])
    )
    return placements().flatMap(({ menu, command: key, label }) => {
      const command = commands.get(key)
      if (!command) return []
      const item: NativeItem = {
        menu,
        id: menu + '.' + key,
        label: label ?? command.displayName ?? String(command.name),
        enabled:
          snapshot.matches('Closed') &&
          isCommandAvailable(command, available) &&
          !disabled(command),
      }
      return [{ item, command }]
    })
  }
  let previous = ''
  const stop = effect(() => {
    void revision.value
    const items = resolve().map(({ item }) => item)
    const next = JSON.stringify(items)
    if (previous === next) return
    previous = next
    void bridge.setCommandMenu(items).catch(reportRejection)
  })
  const remove = bridge.onMenuCommand((id) => {
    const match = resolve().find(({ item }) => item.id === id && item.enabled)
    if (!match) return
    service.send({ type: 'Open' })
    service.send({ type: 'Select command', data: { command: match.command } })
  })
  return () => {
    remove()
    stop()
    subscription.unsubscribe()
    void bridge.setCommandMenu([]).catch(reportRejection)
  }
}
