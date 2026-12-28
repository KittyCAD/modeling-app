import { useSignals } from '@preact/signals-react/runtime'
import { useRef, useState, useEffect } from 'react'
import { EditorDialogFrame } from '@src/lib/editors/dialogs/EditorDialogFrame'
import type { EditorDialogs } from '@src/lib/editors/dialogs/dialogs'

export function EditorDialogsHost({ dialogs }: { dialogs: EditorDialogs }) {
  useSignals()
  const active = dialogs.active.value
  return active ? <Draft key={active.id} dialog={active} /> : null
}

function Draft({
  dialog,
}: {
  dialog: NonNullable<EditorDialogs['active']['value']>
}) {
  useSignals()
  const container = useRef<HTMLDivElement>(null)
  const views = dialog.views.value
  const [mode, setMode] = useState(views[0]?.id ?? '')
  const Component = views.find((view) => view.id === mode)?.Component
  useEffect(() => {
    const opener = document.activeElement
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
    }
  }, [dialog])
  const draft = dialog.draft
  return (
    <div
      ref={container}
      className="pointer-events-none absolute inset-2 z-50 flex items-start justify-end pt-[4.5rem]"
    >
      <EditorDialogFrame
        containerRef={container}
        command={{ name: dialog.title }}
        canSubmit={!dialog.checking.value}
        checking={dialog.checking.value}
        error={dialog.error.value}
        onCancel={dialog.cancel}
        onSubmit={(event) => {
          event.preventDefault()
          void dialog.submit()
        }}
        footerAccessory={
          views.length > 0 && (
            <select
              aria-label="Dialog view"
              value={Component ? mode : ''}
              onChange={(e) => setMode(e.target.value)}
            >
              {views.map((view) => (
                <option key={view.id} value={view.id}>
                  {view.title}
                </option>
              ))}
              <option value="">Code</option>
            </select>
          )
        }
      >
        {Component ? (
          <Component draft={draft} />
        ) : (
          <textarea
            aria-label="Code"
            className="m-3 min-h-32 font-mono"
            value={draft.contents.value}
            onChange={(e) =>
              draft.dispatch({
                changes: {
                  from: 0,
                  to: draft.state.doc.length,
                  insert: e.target.value,
                },
              })
            }
          />
        )}
      </EditorDialogFrame>
    </div>
  )
}
