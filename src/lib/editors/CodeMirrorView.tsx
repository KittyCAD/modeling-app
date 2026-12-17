import type { Signal } from '@preact/signals-core'
import { useEffect, useRef } from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import type { EditorView as NativeEditorView } from '@codemirror/view'
import { CodePreviewPanel } from '@src/lib/editors/CodePreviewPanel'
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
  useSignals()
  const preview = codePreviewFor(view)
  const snapshot = preview.value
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
        preview.value = undefined
      }
    }
  }, [view, mounted, preview])
  useEffect(() => {
    if (active && !snapshot) view.requestMeasure()
  }, [view, active, snapshot])
  return (
    <div className={styles.surface}>
      <div
        ref={parent}
        hidden={Boolean(snapshot)}
        className={`code-mirror-override ${styles.surface}`}
      />
      {snapshot && (
        <CodePreviewPanel
          preview={snapshot}
          onClose={() => {
            preview.value = undefined
          }}
        />
      )}
    </div>
  )
}
