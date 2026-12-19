import { effect } from '@preact/signals-core'
import { factory } from 'plankton'
import { nativeMenuItemsFacet } from '@src/lib/nativeMenus/registry/contract'
import { observe } from '@src/registry/inputs'
import { observations } from '@src/registry/contracts/commands'
import { bindMenu } from '@src/lib/nativeMenus/bindMenu'

export default factory({
  dependencies: {
    placements: observe(nativeMenuItemsFacet),
    commands: observations,
  },
  create: ({ placements, commands }) => ({
    items: [],
    start() {
      const bridge = typeof window === 'undefined' ? undefined : window.electron
      if (!bridge?.setCommandMenu) return
      return effect(() => {
        const service = commands.commandSystemService.current.value
        const scopes = commands.commandScopeService.current.value
        if (!service || !scopes) return
        return bindMenu(
          bridge,
          service,
          () => placements.value,
          () => scopes.activeScopes.value,
          () => commands.commandScopesFacet.value
        )
      })
    },
  }),
})
