import { signal, type ReadonlySignal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import { defineEditorArea } from '@src/lib/editors/areas'
import type { ComponentType } from 'react'

/** Present controls supplied by the Modeling behavior of the same view instance. */
export function createBodiesArea() {
  type Presentation = ReadonlySignal<ComponentType | undefined>
  const panes = new WeakMap<EditorAreaGroup, ReturnType<typeof createSlot>>()
  function createSlot() {
    return signal<Presentation | undefined>(undefined)
  }
  function slot(instance: EditorAreaGroup) {
    const existing = panes.get(instance)
    if (existing) return existing
    const created = createSlot()
    panes.set(instance, created)
    return created
  }
  function ModelingPane({
    context,
  }: {
    context: ReturnType<typeof createSlot>
  }) {
    useSignals()
    const Component = context.value?.value
    return Component ? <Component /> : null
  }
  return {
    Hud: ({ instance }: { instance: EditorAreaGroup }) => (
      <ModelingPane context={slot(instance)} />
    ),
    view: defineEditorArea(({ instance }) => slot(instance))({
      id: 'kcl.bodies',
      label: 'Bodies',
      icon: 'model',
      matches: ({ languageId }) => languageId === 'kcl',
      priority: -150,
      Component: ModelingPane,
    }),
    attach(instance: EditorAreaGroup, presentation: Presentation) {
      const attached = slot(instance)
      attached.value = presentation
      return () => {
        if (attached.peek() === presentation) attached.value = undefined
      }
    },
  }
}
