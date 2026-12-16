import {
  ContextMenuDivider,
  ContextMenuItem,
} from '@src/components/ContextMenu'
import { reportRejection } from '@src/lib/trap'
import type { ModelingSelectionActions } from '@src/lib/kcl/modeling/behavior'

export function selectionMenu(actions?: ModelingSelectionActions) {
  return [
    <ContextMenuDivider key="selection-divider" />,
    <ContextMenuItem
      key="view-source"
      disabled={!actions?.revealSource}
      onClick={() => {
        actions?.revealSource?.().catch(reportRejection)
      }}
    >
      View KCL source code
    </ContextMenuItem>,
    <ContextMenuItem
      key="start-sketch-on-selection"
      disabled={!actions?.startSketch}
      onClick={actions?.startSketch}
    >
      Start sketch on selection
    </ContextMenuItem>,
  ]
}
