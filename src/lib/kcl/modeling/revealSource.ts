import { effect } from '@preact/signals-core'
import { EditorSelection } from '@codemirror/state'
import { sourceRangeToUtf16 } from '@src/lang/errors'
import { loadProjectEditor } from '@src/lib/editors/loadProjectEditor'
import type {
  Editor,
  EditorsService,
  EditorAreaGroup,
} from '@src/lib/editors/registry/contract'
import type { EditorView } from '@codemirror/view'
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

// A reveal can precede the Code surface mounting in its Area.
async function waitForCodeView(
  editors: EditorsService,
  instance: EditorAreaGroup,
  signal: AbortSignal,
  isTarget: () => boolean
) {
  const ready = Promise.withResolvers<EditorView | undefined>()
  const cancel = () => ready.resolve(undefined)
  if (signal.aborted) return
  signal.addEventListener('abort', cancel, { once: true })
  function resolveMountedView() {
    if (
      signal.aborted ||
      !editors.areaGroups.value.includes(instance) ||
      !isTarget()
    ) {
      cancel()
      return
    }
    // Another Tab may own the first group for this document.
    const mounted =
      editors.openingFor(instance.editor) &&
      editors.areaGroups.value.find(
        (group) =>
          group.editor === instance.editor && group.element.value?.isConnected
      )
    const view = editors.areaTarget(mounted?.id ?? instance.id, 'editors.code')
      ?.codeView.value
    if (view?.dom.isConnected) ready.resolve(view)
    else if (view) {
      // A retained CodeMirror can move back into an Area slot without changing signals.
      observer.observe(view.dom.ownerDocument, {
        childList: true,
        subtree: true,
      })
    }
  }
  const observer = new MutationObserver(resolveMountedView)
  const stop = effect(resolveMountedView)
  try {
    return await ready.promise
  } finally {
    stop()
    observer.disconnect()
    signal.removeEventListener('abort', cancel)
  }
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
    let revealingImport = false
    const stop = effect(() => {
      if (
        projects?.currentSession.value !== opening ||
        (!revealingImport && !isCurrent())
      )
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
        // Navigating to an import detaches the originating scene. The project
        // and the destination text still have to match before selecting.
        revealingImport = target !== editor && !apply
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
      if (!code.state.doc.eq(code.state.toText(source))) {
        trap(
          new Error('Render the model again to locate the current KCL source.')
        )
        return
      }
      const [from, to] = sourceRangeToUtf16(range, source)
      code.dispatch({
        selection: EditorSelection.range(
          code.state.toText(source.slice(0, from)).length,
          code.state.toText(source.slice(0, to)).length
        ),
        scrollIntoView: true,
      })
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
