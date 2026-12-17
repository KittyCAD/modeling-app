import { AreaMenu, AreaMenuTarget } from '@src/lib/workspaces/AreaMenu'
import type { Editor } from '@src/lib/editors/registry/contract'
import type { ComponentProps } from 'react'
import type { Signal } from '@preact/signals-core'
import { lazy, Suspense, useContext, useEffect, useRef } from 'react'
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

const CodeHeaderMenu = lazy(() =>
  import('@src/lib/editors/CodeHeaderMenu').then(({ CodeHeaderMenu }) => ({
    default: CodeHeaderMenu,
  }))
)

export function CodeArea({
  editor,
  ...surface
}: ComponentProps<typeof CodeMirrorView> & { editor: Editor }) {
  const header = useContext(AreaMenuTarget)
  return (
    <>
      {header && (
        <AreaMenu>
          <Suspense fallback={null}>
            <CodeHeaderMenu editor={editor} view={surface.view} />
          </Suspense>
        </AreaMenu>
      )}
      <CodeMirrorView {...surface} />
    </>
  )
}
