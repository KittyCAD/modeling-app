import type { EditorsService } from '@src/lib/editors/registry/contract'
import type { EditorSave } from '@src/lib/save/registry/contract'
import { refreshPage } from '@src/lib/utils'
import { isErr } from '@src/lib/trap'
import { useSignals } from '@preact/signals-react/runtime'
import {
  headerHistoryControlsClassName,
  UndoRedoControls,
} from '@src/lib/projectSession/UndoRedoButtons'
import { trap } from '@src/lib/trap'
import type { ProjectHistory } from '@src/lib/projectSession/next/history'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { ComponentProps } from 'react'

export function ProjectHistoryHeaderItem({
  session: opening,
  history,
  editors,
  save,
  keymap,
  keymapScopes,
}: {
  session: OpenProjectSession
  history: ProjectHistory
  editors: EditorsService | undefined
  save: EditorSave | undefined
} & Pick<ComponentProps<typeof UndoRedoControls>, 'keymap' | 'keymapScopes'>) {
  useSignals()
  const reload = async () => {
    for (const editor of editors?.editors.peek() ?? []) {
      if (opening.signal.aborted) return
      if (save?.state(editor).peek().dirty) {
        const error = await save.save(editor)
        if (isErr(error)) return Promise.reject(error)
      }
    }
    if (!opening.signal.aborted) await refreshPage('Top app bar')
  }
  return (
    <UndoRedoControls
      keymap={keymap}
      keymapScopes={keymapScopes}
      className={headerHistoryControlsClassName}
      data-testid="app-header-undo-redo"
      reload={() => {
        void reload().catch(trap)
      }}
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
