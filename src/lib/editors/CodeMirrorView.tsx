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
import { codePreviewFor } from '@src/lib/editors/codePreview'
import styles from './CodeMirrorView.module.css'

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
    return () => {
      container.removeEventListener('input', commitDroppedSearch)
      if (view.dom.parentElement === container) {
        if (mounted) mounted.value = false
        container.removeChild(view.dom)
      }
    }
  }, [view, mounted])
  useEffect(() => {
    if (active) view.requestMeasure()
  }, [view, active])
  return (
    <div ref={parent} className={`code-mirror-override ${styles.surface}`} />
  )
}

const CodePreviewPanel = lazy(() =>
  import('@src/lib/editors/CodePreviewPanel').then(({ CodePreviewPanel }) => ({
    default: CodePreviewPanel,
  }))
)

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
  const changes = codePreviewFor(surface.view)
  const diff = changes.value
  useEffect(
    () => () => {
      changes.value = undefined
    },
    [changes]
  )
  const loading = !!(opening && pendingFileOpen(opening).value)
  const candidate = opening && filePreview(opening).value
  const preview =
    candidate && isPreviewTarget(candidate.owner) ? candidate : undefined
  return (
    <>
      {header && !loading && !preview?.message && !diff && (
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
      {diff && !loading && !preview && (
        <Suspense fallback={null}>
          <CodePreviewPanel
            preview={diff}
            onClose={() => {
              changes.value = undefined
            }}
          />
        </Suspense>
      )}
      <div className={diff ? 'hidden' : 'contents'} inert={loading || !!diff}>
        {!preview?.message && (
          <CodeMirrorView {...surface} active={surface.active && !diff} />
        )}
      </div>
    </>
  )
}
