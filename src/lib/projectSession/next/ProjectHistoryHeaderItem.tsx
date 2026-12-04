import { editorsService } from '@src/lib/editors/registry/contract'
import { editorSaveService } from '@src/lib/save/registry/contract'
import { refreshPage } from '@src/lib/utils'
import { isErr } from '@src/lib/trap'
import { useSignals } from '@preact/signals-react/runtime'
import { UndoRedoControls } from '@src/components/UndoRedoButtons'
import { projectHistoryService } from '@src/lib/projectSession/next/history'
import { trap } from '@src/lib/trap'
import type { AppHeaderItemProps } from '@src/registry/contracts/appHeader'

export function ProjectHistoryHeaderItem({
  app,
  context,
  className,
}: AppHeaderItemProps) {
  useSignals()
  if (context.type !== 'project') return null
  const history = app.registry
    .optional(projectHistoryService)
    ?.forSession(context.session)
  if (!history) return null
  const reload = async () => {
    const save = app.registry.optional(editorSaveService)
    const editors = app.registry.optional(editorsService)
    const opening = context.session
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
      className={`${className} flex items-center px-2 border-x border-chalkboard-30 dark:border-chalkboard-80`}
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
