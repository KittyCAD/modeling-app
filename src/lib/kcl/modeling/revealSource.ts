import { effect } from '@preact/signals-core'
import { EditorSelection, type TransactionSpec } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { sourceRangeToUtf16 } from '@src/lang/errors'
import { loadProjectEditor } from '@src/lib/editors/loadProjectEditor'
import type { Editor, EditorsService } from '@src/lib/editors/registry/contract'
import type { ModelingSourceLocation } from '@src/lib/kcl/modeling/behavior'
import type { ProjectSessionService } from '@src/lib/projectSession/next/contract'
import { isErr, trap } from '@src/lib/trap'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'

export function createModelingSourceNavigation({
  editor,
  editors,
  projects,
  files,
  onDispose,
}: {
  editor: Editor
  editors: EditorsService
  projects: ProjectSessionService | undefined
  files: FileOperationsRegistryService
  onDispose: (dispose: () => void) => void
}) {
  const opening = projects?.currentSession.peek()
  let closed = false
  let pending: AbortController | undefined
  onDispose(() => {
    closed = true
    pending?.abort()
  })
  return async ({ path, range, source, isCurrent }: ModelingSourceLocation) => {
    if (closed || editor.signal.aborted || !isCurrent()) return
    pending?.abort()
    const request = new AbortController()
    pending = request
    const stop = effect(() => {
      if (!isCurrent() || projects?.currentSession.value !== opening)
        request.abort()
    })
    try {
      if (request.signal.aborted) return
      const target = path
        ? await loadProjectEditor(
            path,
            editors,
            () => projects,
            () => files,
            {
              signal: request.signal,
              reuseExisting: true,
            }
          )
        : editor
      if (request.signal.aborted) return
      if (isErr(target)) {
        trap(target)
        return
      }
      const instance =
        editors.views
          .peek()
          .find(
            (view) =>
              view.editor === target &&
              editors.viewState(view).peek().selected?.id === 'editors.code' &&
              view.codeView.peek()
          ) ?? editors.createView(target, 'editors.code')
      if (isErr(instance)) {
        trap(instance)
        return
      }
      if (request.signal.aborted) return
      editors.revealView(instance.id)
      const code = instance.codeView.peek()
      if (!code) return
      if (!revealKclSourceRange(code, { range, source })) {
        trap(
          new Error('Render the model again to locate the current KCL source.')
        )
      }
    } finally {
      stop()
      if (pending === request) pending = undefined
    }
  }
}

export function revealKclSourceRange(
  editor: EditorView,
  { range, source }: Pick<ModelingSourceLocation, 'range' | 'source'>,
  annotations?: TransactionSpec['annotations']
) {
  const { state } = editor
  if (!state.doc.eq(state.toText(source))) return false
  const [from, to] = sourceRangeToUtf16(range, source)
  editor.dispatch({
    selection: EditorSelection.range(
      state.toText(source.slice(0, from)).length,
      state.toText(source.slice(0, to)).length
    ),
    scrollIntoView: true,
    annotations,
  })
  return true
}
