import { useSignals } from '@preact/signals-react/runtime'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import type { ModelingSourceLocation } from '@src/lib/kcl/modeling/revealSource'
import { computed, signal, type ReadonlySignal } from '@preact/signals-core'
import { lazy, Suspense, type ComponentType } from 'react'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import { defineEditorArea } from '@src/lib/editors/areas'
import type { ModelingFeatureTreeExecution } from '@src/lib/kcl/featureTree/modelingExecution'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'

const FeatureTreeMenu = lazy(() =>
  import('@src/lib/kcl/featureTree/FeatureTreeMenu').then(
    ({ FeatureTreeMenu }) => ({ default: FeatureTreeMenu })
  )
)

export interface ModelingFeatureTreeProps {
  execution: ModelingFeatureTreeExecution
  fileOperations: FileOperationsRegistryService
  openModeling: () => void
}

export interface ModelingFeatureTreeSurface {
  fileOperations: FileOperationsRegistryService
  execution: ModelingFeatureTreeExecution
  revealSource?: (location: ModelingSourceLocation) => Promise<void>
  activateCommands?: ReadonlySignal<(() => void) | undefined>
  tree: ReadonlySignal<ComponentType<ModelingFeatureTreeProps> | undefined>
}

const FeatureTreeEditorView = lazy(() =>
  import('@src/lib/kcl/featureTree/FeatureTreeEditorView').then(
    ({ FeatureTreeEditorView }) => ({
      default: FeatureTreeEditorView,
    })
  )
)

/** Follow the visible Modeling surface for this group, including a duplicate. */
export function createFeatureTreeArea(
  openModeling: (instance: EditorAreaGroup) => void,
  modelingOpen: ReadonlySignal<boolean>,
  modelingTarget: (instance: EditorAreaGroup) => EditorAreaGroup
) {
  const owners = new WeakMap<EditorAreaGroup, ReturnType<typeof newSlot>>()
  function newSlot() {
    return signal<ModelingFeatureTreeSurface | undefined>(undefined)
  }
  function slot(instance: EditorAreaGroup) {
    const existing = owners.get(instance)
    if (existing) return existing
    const created = newSlot()
    owners.set(instance, created)
    return created
  }
  return {
    view: defineEditorArea(({ instance }) => ({
      surface: computed(() => slot(modelingTarget(instance)).value),
      modelingOpen,
      openModeling: () => openModeling(modelingTarget(instance)),
    }))({
      id: 'kcl.feature-tree',
      Unbound: () => (
        <p className="m-auto p-4 text-center text-sm text-2">
          Open a KCL model to see its sketches and features.
        </p>
      ),
      zookeeper: { placement: 'left' },
      label: 'Feature Tree',
      icon: 'model',
      matches: ({ languageId }) => languageId === 'kcl',
      priority: -130,
      Component: function FeatureTreeArea({ context }) {
        useSignals()
        // The workspace palette may belong to a pane locked to another file.
        const surface = context.surface.value
        const activate =
          surface && !surface.execution.value.readOnly
            ? surface.activateCommands?.value
            : undefined
        return (
          <>
            {activate && (
              <AreaMenu>
                <Suspense fallback={null}>
                  <FeatureTreeMenu activate={activate} />
                </Suspense>
              </AreaMenu>
            )}
            <Suspense fallback={null}>
              <FeatureTreeEditorView context={context} />
            </Suspense>
          </>
        )
      },
    }),
    attach: (
      instance: EditorAreaGroup,
      surface: ModelingFeatureTreeSurface
    ) => {
      const active = slot(instance)
      active.value = surface
      return () => {
        if (active.peek() === surface) active.value = undefined
      }
    },
  }
}
