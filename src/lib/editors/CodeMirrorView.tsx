import { useSignals } from '@preact/signals-react/runtime'
import { createPortal } from 'react-dom'
import { DockedHeaderActions } from '@src/components/layout/Panel'
import { formatterFor } from '@src/lib/editors/format'
import type { Signal } from '@preact/signals-core'
import { useEffect, useRef, useContext } from 'react'
import type { EditorView as NativeEditorView } from '@codemirror/view'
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
  useSignals()
  const format = formatterFor(view).value
  const actions = useContext(DockedHeaderActions)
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
    <div ref={parent} className={`code-mirror-override ${styles.surface}`}>
      {format &&
        actions &&
        createPortal(
          <button
            type="button"
            className="px-2 text-xs hover:underline"
            onClick={() => {
              format(view)
            }}
          >
            Format code
          </button>,
          actions
        )}
    </div>
  )
}
