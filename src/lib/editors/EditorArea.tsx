import { attachEditorSurface } from '@src/lib/editors/focus'
import type { Signal } from '@preact/signals-core'
import type { AreaConfig } from '@src/lib/workspaces/layout'
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import type {
  EditorAreaGroup,
  EditorsService,
} from '@src/lib/editors/registry/contract'

/** Render the selected contribution while the editor retains its buffer and resources. */
export function EditorArea({
  config,
  instance,
  editors,
  active = true,
  presentationLifetime,
  areaId,
  primary = true,
  documentHistory,
  workspaceRole,
  workspaceId,
}: {
  config?: AreaConfig
  instance: EditorAreaGroup
  editors: EditorsService
  active?: boolean
  presentationLifetime?: AbortSignal
  areaId?: string
  primary?: boolean
  documentHistory?: boolean
  workspaceRole?: 'primary' | 'additional'
  workspaceId?: string
}) {
  useSignals()
  const root = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (root.current) return attachEditorSurface(root.current, instance)
  }, [instance])
  useEffect(() => {
    if (!primary) return
    const element = instance.element as Signal<HTMLElement | undefined>
    const mounted = root.current ?? undefined
    element.value = mounted
    return () => {
      if (element.peek() === mounted) element.value = undefined
    }
  }, [instance, primary])
  const {
    selected,
    binding: selectedBinding,
    available,
  } = editors.areaState(instance).value
  const preferred = available.find(({ id }) => id === areaId)
  const requestedBinding = useMemo(
    () => areaId && editors.observeBinding?.(instance, areaId),
    [editors, instance, areaId]
  )
  const preferredId = preferred?.id
  useLayoutEffect(() => {
    if (preferredId)
      return editors.bindArea?.(instance, preferredId, config, workspaceId)
  }, [editors, instance, preferredId, config, workspaceId])
  if (areaId && !preferred) return null
  const binding =
    preferred && preferred !== selected && requestedBinding
      ? (requestedBinding.value ?? { type: 'unbound' as const })
      : selectedBinding
  return (
    <div
      ref={root}
      data-document-history={documentHistory || undefined}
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
          workspaceRole={workspaceRole}
          presentationLifetime={presentationLifetime}
        />
      ) : (
        <p className="p-3 text-sm">
          {binding.type === 'error'
            ? binding.error.message
            : selected
              ? 'Preparing Area...'
              : 'No Area is available for this buffer.'}
        </p>
      )}
    </div>
  )
}
