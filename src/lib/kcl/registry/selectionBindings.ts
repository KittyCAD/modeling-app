import { selectionClickBindings } from '@src/lib/selectionClickBindings'
import { keymapFacet } from '@src/registry/contracts/keymap'
import { contribute } from 'plankton'

export const selectionBindingsExtension = contribute(
  keymapFacet,
  () => ({ source: 'Base', bindings: selectionClickBindings }),
  { key: 'modeling-selection-bindings' }
)
