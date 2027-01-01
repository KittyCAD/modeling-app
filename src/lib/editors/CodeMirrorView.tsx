import type { EditorView as NativeEditorView } from '@codemirror/view'
import type { Signal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { getActionButtonClasses } from '@src/components/actionButtonStyles'
import type { Editor } from '@src/lib/editors/registry/contract'
import {
  filePreview,
  pendingFileOpen,
} from '@src/lib/projectSession/next/pendingFileOpen'
import { AreaMenu, AreaMenuTarget } from '@src/lib/workspaces/AreaMenu'
import type { ComponentProps } from 'react'
import { lazy, Suspense, useContext, useEffect, useRef } from 'react'
import styles from './CodeMirrorView.module.css'

const scrollPositions = new WeakMap<
  NativeEditorView,
  Pick<NativeEditorView['state'], 'doc' | 'selection'> & {
    top: number
    left: number
  }
>()

/** Attach the presentation-owned CodeMirror surface without resetting or destroying it on unmount. */
export function CodeMirrorView({
  view,
  mounted,
  active,
}: {
  mounted?: Signal<boolean>
  view: NativeEditorView
  active: boolean
}) {
  const parent = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const container = parent.current
    if (!container) return
    container.appendChild(view.dom)
    // CodeMirror reads Find on keyup or change. A drop can precede both.
    function commitDroppedSearch(event: Event) {
      const input = event.target
      if (
        event instanceof InputEvent &&
        event.inputType === 'insertFromDrop' &&
        input instanceof HTMLInputElement &&
        input.matches('.cm-search input[name=search]')
      ) {
        input.dispatchEvent(new Event('change'))
      }
    }
    container.addEventListener('input', commitDroppedSearch)
    if (mounted) mounted.value = true
    const saved = scrollPositions.get(view)
    scrollPositions.delete(view)
    if (
      saved?.doc === view.state.doc &&
      saved.selection.eq(view.state.selection)
    ) {
      view.scrollDOM.scrollTop = saved.top
      view.scrollDOM.scrollLeft = saved.left
    }
    // A workspace can detach the entire portal before this effect cleans up.
    const scroller = view.scrollDOM
    let top = scroller.scrollTop
    let left = scroller.scrollLeft
    const remember = () => {
      top = scroller.scrollTop
      left = scroller.scrollLeft
    }
    scroller.addEventListener('scroll', remember)
    return () => {
      container.removeEventListener('input', commitDroppedSearch)
      if (view.dom.parentElement === container) {
        if (scroller.isConnected && scroller.getClientRects().length) remember()
        const { doc, selection } = view.state
        scrollPositions.set(view, { doc, selection, top, left })
        if (mounted) mounted.value = false
        container.removeChild(view.dom)
      }
      scroller.removeEventListener('scroll', remember)
    }
  }, [view, mounted])
  useEffect(() => {
    if (active) view.requestMeasure()
  }, [view, active])
  return (
    <div ref={parent} className={`code-mirror-override ${styles.surface}`} />
  )
}

const CodeHeaderMenu = lazy(() =>
  import('@src/lib/editors/CodeHeaderMenu').then(({ CodeHeaderMenu }) => ({
    default: CodeHeaderMenu,
  }))
)

export function CodeArea({
  editor,
  opening,
  isPreviewTarget,
  ...surface
}: ComponentProps<typeof CodeMirrorView> & {
  editor: Editor
  opening?: AbortSignal
  isPreviewTarget: (ownerId: symbol) => boolean
}) {
  useSignals()
  const header = useContext(AreaMenuTarget)
  const loading = !!(opening && pendingFileOpen(opening).value)
  const candidate = opening && filePreview(opening).value
  const preview =
    candidate && isPreviewTarget(candidate.owner) ? candidate : undefined
  return (
    <>
      {header && !loading && !preview?.message && (
        <AreaMenu>
          <Suspense fallback={null}>
            <CodeHeaderMenu editor={editor} view={surface.view} />
          </Suspense>
        </AreaMenu>
      )}
      {loading && (
        <div
          role="status"
          aria-label="Loading file"
          className="p-3 text-[13px] text-2"
        >
          Loading file…
        </div>
      )}
      {preview && (
        <div className="flex flex-col items-start gap-2 p-3 text-sm">
          {preview.message && <p>{preview.message}</p>}
          {preview.openAnyway && (
            <button
              type="button"
              className={getActionButtonClasses({
                variant: 'primary',
                size: 'sm',
              })}
              onClick={preview.openAnyway}
            >
              Open anyway
            </button>
          )}
          {preview.importFile && (
            <button
              type="button"
              className={getActionButtonClasses({
                variant: 'primary',
                size: 'sm',
              })}
              onClick={preview.importFile}
            >
              Import in current file
            </button>
          )}
        </div>
      )}
      <div className="contents" inert={loading}>
        {!preview?.message && <CodeMirrorView {...surface} />}
      </div>
    </>
  )
}
