import { useFollowSession } from '@src/lib/zookeeper/useFollowSession'
import { useSignals } from '@preact/signals-react/runtime'
import {
  pendingFileOpen,
  filePreview,
} from '@src/lib/projectSession/next/pendingFileOpen'
import { AreaMenu, AreaMenuTarget } from '@src/lib/workspaces/AreaMenu'
import { codeErrors } from '@src/lib/editors/diagnostics'
import type {
  Editor,
  EditorAreaGroup,
} from '@src/lib/editors/registry/contract'
import type { ComponentProps } from 'react'
import type { Signal } from '@preact/signals-core'
import { lazy, Suspense, useContext, useEffect, useRef } from 'react'
import { EditorView as NativeEditorView } from '@codemirror/view'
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
    if (mounted) mounted.value = true
    return () => {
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

export function CodeErrorIndicator({
  instance,
  reveal,
}: {
  instance: EditorAreaGroup
  reveal: () => void
}) {
  useSignals()
  const view = instance.codeView.value
  if (!view) return null
  const count = codeErrors(view).value.length
  if (!count) return null

  return (
    <button
      type="button"
      aria-label="Show first code error"
      title="Show first code error"
      className="m-0 min-w-5 rounded-full border-0 bg-red-600 px-1 text-xs text-white"
      onClick={() => {
        reveal()
        // A collapsed Area needs to rejoin the document before CodeMirror can measure it.
        requestAnimationFrame(() => {
          const first = codeErrors(view).value[0]
          if (
            !first ||
            !view.dom.isConnected ||
            first.from > view.state.doc.length
          )
            return
          view.dispatch({
            effects: NativeEditorView.scrollIntoView(first.from, {
              y: 'center',
            }),
          })
        })
      }}
    >
      {count}
    </button>
  )
}

const CodeHeaderMenu = lazy(() =>
  import('@src/lib/editors/CodeHeaderMenu').then(({ CodeHeaderMenu }) => ({
    default: CodeHeaderMenu,
  }))
)

const FollowEditor = lazy(() =>
  import('@src/lib/zookeeper/components/FollowEditor').then((module) => ({
    default: module.FollowEditor,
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
  const follow = useFollowSession()
  const tracking = opening && follow?.running.value && follow.following.value
  const display = tracking ? follow.display.value : undefined
  const header = useContext(AreaMenuTarget)
  const loading = !!(opening && pendingFileOpen(opening).value)
  const candidate = opening && filePreview(opening).value
  const preview =
    candidate && isPreviewTarget(candidate.owner) ? candidate : undefined
  return (
    <>
      {header && !tracking && !loading && !preview?.message && (
        <AreaMenu>
          <Suspense fallback={null}>
            <CodeHeaderMenu editor={editor} view={surface.view} />
          </Suspense>
        </AreaMenu>
      )}
      {loading && (
        <div role="status" aria-label="Loading file">
          Loading file…
        </div>
      )}
      {preview && (
        <div className="flex flex-col items-start gap-2 p-3 text-sm">
          {preview.message && <p>{preview.message}</p>}
          {preview.openAnyway && (
            <button
              type="button"
              className="action-button"
              onClick={preview.openAnyway}
            >
              Open anyway
            </button>
          )}
          {preview.importFile && (
            <button
              type="button"
              className="action-button"
              onClick={preview.importFile}
            >
              Import in current file
            </button>
          )}
        </div>
      )}
      <div className="relative min-h-0 flex-1">
        <div className="h-full" inert={loading || !!tracking}>
          {!preview?.message && <CodeMirrorView {...surface} />}
        </div>
        {display && (
          <Suspense fallback={null}>
            <FollowEditor path={display.path} code={display.code} />
          </Suspense>
        )}
      </div>
    </>
  )
}
