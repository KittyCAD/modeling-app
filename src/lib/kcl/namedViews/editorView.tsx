import { computed, signal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { getActionButtonClasses } from '@src/components/actionButtonStyles'
import { reportRejection } from '@src/lib/trap'
import type {
  EditorsService,
  EditorAreaGroup,
} from '@src/lib/editors/registry/contract'
import type { createModelingPaneTarget } from '@src/lib/kcl/registry/modelingPaneTarget'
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

function Views({
  owner,
  showModeling,
}: {
  owner: NamedViewsOwner
  showModeling: () => boolean
}) {
  useSignals()
  const Pane = owner.behavior.presentation.value?.NamedViews
  if (Pane) return <Pane views={owner.views} showModeling={showModeling} />
  return (
    <Suspense fallback={null}>
      <ReferenceViews
        execState={owner.views.execState.value}
        active={owner.views.active.value}
        activate={owner.views.activate}
        showModeling={showModeling}
        actionsDisabled={!owner.views.ready.value}
      />
    </Suspense>
  )
}

export function createNamedViewsArea(
  target: Pick<
    ReturnType<typeof createModelingPaneTarget>,
    'projectViews' | 'modelingViews' | 'preferred'
  >,
  editors: () => Pick<EditorsService, 'selectArea' | 'revealArea'>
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
    Hud: function NamedViewsHud(
      this: void,
      { instance }: { instance: EditorAreaGroup }
    ) {
      useSignals()
      const local = slot(instance)
      const owner = local.value
      return owner ? (
        <Views owner={owner} showModeling={() => local.peek() === owner} />
      ) : null
    },
    contribution: defineEditorArea(({ instance }) => {
      const modeling = computed(target.modelingViews)
      const destination = computed(() => {
        if (!target.projectViews().includes(instance)) return
        const panes = modeling.value
        return panes.length ? target.preferred(panes) : instance
      })
      const owner = computed(() => {
        const view = destination.value
        return view && slot(view).value
      })
      return { destination, owner, modeling, local: slot(instance) }
    })({
      id: 'kcl.named-views',
      Unbound: () => (
        <p className="m-auto p-4 text-center text-sm text-2">
          Open a model to save camera views.
        </p>
      ),
      label: 'Named Views',
      icon: 'namedView',
      priority: -145,
      matches: ({ languageId }) => languageId === 'kcl',
      Component: function NamedViewsEditor({
        context,
        instance,
        workspaceRole,
      }) {
        useSignals()
        const workspace = workspaceRole !== undefined
        const owner = workspace ? context.local.value : context.owner.value
        const destination = workspace ? instance : context.destination.value
        const showModeling = () => {
          if (workspace) {
            if (context.local.peek() !== owner) return false
            editors().revealArea(instance.id, 'kcl.modeling')
            return true
          }
          if (
            !destination ||
            context.destination.peek() !== destination ||
            context.owner.peek() !== owner
          )
            return false
          const service = editors()
          if (!context.modeling.peek().includes(destination)) {
            const error = service.selectArea(destination.id, 'kcl.modeling')
            if (error) reportRejection(error)
            if (!target.modelingViews().includes(destination)) return false
          }
          service.revealArea(destination.id)
          return true
        }
        if (owner) return <Views owner={owner} showModeling={showModeling} />
        if (!workspace && context.modeling.value.length > 0) {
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
            <button
              type="button"
              className={getActionButtonClasses({
                variant: 'primary',
                size: 'sm',
              })}
              onClick={showModeling}
            >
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
        if (current.peek() !== owner) return
        current.value = undefined
      }
    },
  }
}
