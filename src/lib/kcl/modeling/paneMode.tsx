import { signal, type ReadonlySignal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import type { EditorViewInstance } from '@src/lib/editors/registry/contract'
import { defineEditorView } from '@src/lib/editors/views'
import type { ComponentType } from 'react'

/** Present controls supplied by the Modeling behavior of the same view instance. */
export function createModelingPaneMode(id: string, label: string) {
  type Presentation = ReadonlySignal<ComponentType | undefined>
  const panes = new WeakMap<EditorViewInstance, ReturnType<typeof createSlot>>()
  function createSlot() {
    return signal<Presentation | undefined>(undefined)
  }
  function slot(instance: EditorViewInstance) {
    const existing = panes.get(instance)
    if (existing) return existing
    const created = createSlot()
    panes.set(instance, created)
    return created
  }
  return {
    view: defineEditorView(({ instance }) => slot(instance))({
      id,
      label,
      matches: ({ languageId }) => languageId === 'kcl',
      priority: -150,
      Component: function ModelingPane({ context }) {
        useSignals()
        const Component = context.value?.value
        return Component ? <Component /> : null
      },
    }),
    attach(instance: EditorViewInstance, presentation: Presentation) {
      const attached = slot(instance)
      attached.value = presentation
      return () => {
        if (attached.peek() === presentation) attached.value = undefined
      }
    },
  }
}
