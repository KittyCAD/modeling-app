import type { Signal } from '@preact/signals-core'
import { useEffect, useMemo, useRef } from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import type {
  EditorViewInstance,
  EditorsService,
} from '@src/lib/editors/registry/contract'

export function useEditorBinding(
  editors: EditorsService,
  instance: EditorViewInstance,
  modeId: string | undefined,
  fallback: 'selected' | 'empty'
) {
  useSignals()
  const view = editors.viewState(instance).value
  const preferred = view.available.find(({ id }) => id === modeId)
  const binding = useMemo(
    () => preferred && editors.observeBinding?.(instance, preferred.id),
    [editors, instance, preferred]
  )
  useEffect(() => {
    if (preferred) editors.bindMode?.(instance, preferred.id)
  }, [editors, instance, preferred])
  const useSelected = preferred
    ? preferred === view.selected
    : fallback === 'selected'
  return {
    selected: view.selected,
    preferred,
    binding: useSelected
      ? view.binding
      : (binding?.value ?? { type: 'unbound' as const }),
  }
}

/** Render the selected contribution while the editor retains its buffer and resources. */
export function EditorView({
  instance,
  editors,
  active = true,
  presentationLifetime,
  modeId,
}: {
  instance: EditorViewInstance
  editors: EditorsService
  active?: boolean
  presentationLifetime?: AbortSignal
  modeId?: string
}) {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const element = instance.element as Signal<HTMLElement | undefined>
    const mounted = root.current ?? undefined
    element.value = mounted
    return () => {
      if (element.peek() === mounted) element.value = undefined
    }
  }, [instance])
  const { binding, selected, preferred } = useEditorBinding(
    editors,
    instance,
    modeId,
    'selected'
  )
  return (
    <div
      ref={root}
      tabIndex={-1}
      className="flex h-full min-h-0 w-full min-w-0 outline-none"
      onPointerDownCapture={(event) => {
        const target = event.target
        if (!(target instanceof Element)) return
        const control = target.closest(
          'button, input, textarea, select, a[href], [contenteditable="true"], [tabindex]'
        )
        if (!control || control === event.currentTarget)
          event.currentTarget.focus({ preventScroll: true })
      }}
    >
      {binding.type === 'ready' ? (
        <binding.Component
          key={preferred?.id ?? selected?.id}
          editor={instance.editor}
          instance={instance}
          active={active}
          presentationLifetime={presentationLifetime}
        />
      ) : (
        <p className="p-3 text-sm">
          {binding.type === 'error'
            ? binding.error.message
            : selected
              ? 'Preparing mode...'
              : 'No mode is available for this buffer.'}
        </p>
      )}
    </div>
  )
}
