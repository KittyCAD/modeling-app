import { signal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import { defineEditorArea } from '@src/lib/editors/areas'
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

export function createNamedViewsArea(
  openModeling: (instance: EditorAreaGroup) => void
) {
  const owners = new WeakMap<EditorAreaGroup, ReturnType<typeof createSlot>>()
  function createSlot() {
    return signal<NamedViewsOwner | undefined>()
  }
  function slot(instance: EditorAreaGroup) {
    const previous = owners.get(instance)
    if (previous) return previous
    const owner = createSlot()
    owners.set(instance, owner)
    return owner
  }
  return {
    contribution: defineEditorArea(({ instance }) => ({
      owner: slot(instance),
      openModeling: () => openModeling(instance),
    }))({
      id: 'kcl.named-views',
      label: 'Named Views',
      icon: 'namedView',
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
                execution={owner.views.execution.value}
                active={owner.views.active.value}
                activate={owner.views.activate}
                actionsDisabled={!owner.views.ready.value}
              />
            </Suspense>
          )
        return (
          <div className="p-2">
            <button type="button" onClick={context.openModeling}>
              Open Modeling
            </button>
          </div>
        )
      },
    }),
    attach(instance: EditorAreaGroup, owner: NamedViewsOwner) {
      const current = slot(instance)
      current.value = owner
      return () => {
        if (current.peek() === owner) current.value = undefined
      }
    },
  }
}
