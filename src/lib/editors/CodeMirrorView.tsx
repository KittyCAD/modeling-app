import type { Signal } from '@preact/signals-core'
import { useEffect, useRef } from 'react'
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
