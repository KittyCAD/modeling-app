import { contract, contribute, Facet } from 'plankton'
import type { NativeItem } from '@src/lib/nativeMenus/items'

/** The command supplies the label, scope and enabled state by default. */
export type NativeMenuPlacement = {
  menu: NativeItem['menu']
  command: string
  label?: string
  order?: number
}

export const { nativeMenuItemsFacet } = contract({
  nativeMenuItemsFacet: new Facet<
    NativeMenuPlacement,
    readonly NativeMenuPlacement[]
  >('native-menu.items', (items) =>
    [...items].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
  ),
})
export function provideNativeMenuItem(item: NativeMenuPlacement) {
  return contribute(nativeMenuItemsFacet, () => item, {
    key: item.menu + '.' + item.command,
  })
}
