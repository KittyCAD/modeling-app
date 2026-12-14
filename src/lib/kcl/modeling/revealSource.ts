import { waitForCodeView } from '@src/lib/editors/waitForCodeView'
import { effect } from '@preact/signals-core'
import { EditorSelection, type TransactionSpec } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { sourceRangeToUtf16 } from '@src/lang/errors'
import { loadProjectEditor } from '@src/lib/editors/loadProjectEditor'
import type { Editor, EditorsService } from '@src/lib/editors/registry/contract'
import type { SourceRange } from '@rust/kcl-lib/bindings/SourceRange'
import type { ProjectSessionService } from '@src/lib/projectSession/next/contract'
import { isErr, trap } from '@src/lib/trap'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'

/** A selected location is meaningful only for the execution that supplied its text. */
export interface ModelingSourceLocation {
  path?: string
  range: SourceRange
  source: string
  isCurrent: () => boolean
  apply?: (view: EditorView) => void
}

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
  const opening = editors.openingFor(editor) ?? projects?.currentSession.peek()
  let closed = false
  let pending: AbortController | undefined
  onDispose(() => {
    closed = true
    pending?.abort()
  })
  return async ({
    path,
    range,
    source,
    isCurrent,
    apply,
  }: ModelingSourceLocation) => {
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
      // Project Workspaces share the document's primary group across Areas.
      // Standalone tabs each display one selection, so preserve other selections.
      const existing = opening
        ? editors
            .areaGroupsForProject(opening)
            .find((group) => group.editor === target)
        : editors.areaGroups
            .peek()
            .find(
              (group) =>
                group.editor === target &&
                editors.areaState(group).peek().selected?.id === 'editors.code'
            )
      const instance =
        existing ?? editors.createAreaGroup(target, 'editors.code')
      if (isErr(instance)) {
        trap(instance)
        return
      }
      if (request.signal.aborted) return
      if (opening) {
        editors.bindArea?.(instance, 'editors.code')
        editors.revealArea(instance.id, 'editors.code')
      } else editors.revealArea(instance.id)
      const binding = editors.observeBinding?.(instance, 'editors.code')
      const code = await waitForCodeView(
        editors,
        instance,
        request.signal,
        () =>
          opening
            ? editors.areaGroupsForProject(opening).includes(instance) &&
              binding?.value?.type !== 'error'
            : editors.areaState(instance).value.selected?.id === 'editors.code'
      )
      if (!code?.dom.isConnected || request.signal.aborted) return
      if (!revealKclSourceRange(code, { range, source })) {
        trap(
          new Error('Render the model again to locate the current KCL source.')
        )
        return
      }
      if (
        apply &&
        !request.signal.aborted &&
        !target.readOnly.peek() &&
        !code.state.readOnly
      )
        apply(code)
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
