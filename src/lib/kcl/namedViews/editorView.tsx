import { computed, signal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import type { EditorViewInstance } from '@src/lib/editors/registry/contract'
import type { createModelingPaneTarget } from '@src/lib/kcl/registry/modelingPaneTarget'
import { defineEditorView } from '@src/lib/editors/views'
import type { ModelingBehavior } from '@src/lib/kcl/modeling/behavior'
import type { ModelingNamedViews } from '@src/lib/kcl/namedViews/modelingSession'
import { lazy, Suspense } from 'react'

const ReferenceViews = lazy(() =>
  import('@src/lib/kcl/namedViews/NamedViewsContents').then(
    ({ NamedViewsContents }) => ({
      default: NamedViewsContents,
    })
  )
)

interface NamedViewsOwner {
  views: ModelingNamedViews
  behavior: Pick<ModelingBehavior, 'presentation'>
}

export function createNamedViewsEditorMode(
  target: Pick<
    ReturnType<typeof createModelingPaneTarget>,
    'projectViews' | 'modelingViews' | 'preferred'
  >,
  openModeling: (instance: EditorViewInstance) => void
) {
  const owners = new WeakMap<
    EditorViewInstance,
    ReturnType<typeof createSlot>
  >()
  function createSlot() {
    return signal<NamedViewsOwner | undefined>()
  }
  function slot(instance: EditorViewInstance) {
    const previous = owners.get(instance)
    if (previous) return previous
    const owner = createSlot()
    owners.set(instance, owner)
    return owner
  }
  return {
    contribution: defineEditorView(({ instance }) => {
      const modeling = computed(target.modelingViews)
      const owner = computed(() => {
        const views = target.projectViews()
        if (!views.includes(instance)) return
        const panes = modeling.value
        // A single Modeling pane is unambiguous before its first interaction.
        // Switching the same tab to Named Views also retains its own session.
        const view = target.preferred(panes)
        if (view) return slot(view).value
        if (panes.length === 0) return slot(instance).value
      })
      return { owner, modeling, openModeling: () => openModeling(instance) }
    })({
      id: 'kcl.named-views',
      label: 'Named Views',
      priority: -145,
      matches: ({ languageId }) => languageId === 'kcl',
      Component: function NamedViewsEditor({ context }) {
        useSignals()
        const owner = context.owner.value
        const Pane = owner?.behavior.presentation.value?.NamedViews
        if (owner && Pane) return <Pane views={owner.views} />
        if (owner)
          return (
            <Suspense fallback={null}>
              <ReferenceViews
                execState={owner.views.execState.value}
                active={owner.views.active.value}
                activate={owner.views.activate}
                actionsDisabled={!owner.views.ready.value}
              />
            </Suspense>
          )
        if (context.modeling.value.length > 0) {
          return (
            <p className="p-2">
              {context.modeling.value.length === 1
                ? 'Waiting for Modeling...'
                : 'Select a Modeling pane to show its named views.'}
            </p>
          )
        }
        return (
          <div className="p-2">
            <button type="button" onClick={context.openModeling}>
              Open Modeling
            </button>
          </div>
        )
      },
    }),
    attach(instance: EditorViewInstance, owner: NamedViewsOwner) {
      const current = slot(instance)
      current.value = owner
      return () => {
        if (current.peek() !== owner) return
        current.value = undefined
      }
    },
  }
}
