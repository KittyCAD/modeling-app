import { useSignals } from '@preact/signals-react/runtime'
import {
  headerHistoryControlsClassName,
  UndoRedoControls,
} from '@src/lib/projectSession/UndoRedoButtons'
import { trap } from '@src/lib/trap'
import type { ProjectHistory } from '@src/lib/projectSession/next/history'
import type { ComponentProps } from 'react'

export function ProjectHistoryHeaderItem({
  history,
  keymap,
  keymapScopes,
}: {
  history: ProjectHistory
} & Pick<ComponentProps<typeof UndoRedoControls>, 'keymap' | 'keymapScopes'>) {
  useSignals()
  return (
    <UndoRedoControls
      keymap={keymap}
      keymapScopes={keymapScopes}
      className={headerHistoryControlsClassName}
      data-testid="app-header-undo-redo"
      undoDisabled={!history.canUndo.value}
      redoDisabled={!history.canRedo.value}
      undo={() => {
        void history.run('undo').catch(trap)
      }}
      redo={() => {
        void history.run('redo').catch(trap)
      }}
    />
  )
}
