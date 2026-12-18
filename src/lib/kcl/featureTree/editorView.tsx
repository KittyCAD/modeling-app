import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import { featureTreeParseNotice } from '@src/lib/kcl/featureTree/modelingDiagnostics'
import { ParseFailureNotice } from '@src/lib/kcl/featureTree/ParseFailureNotice'
import type { ModelingSourceLocation } from '@src/lib/kcl/modeling/revealSource'
import { signal, type ReadonlySignal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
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

const FeatureTreeRows = lazy(() =>
  import('@src/lib/kcl/featureTree/FeatureTreeRows').then(
    ({ FeatureTreeRows }) => ({ default: FeatureTreeRows })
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
  tree: ReadonlySignal<ComponentType<ModelingFeatureTreeProps> | undefined>
}

interface FeatureTreeEditorContext {
  surface: ReadonlySignal<ModelingFeatureTreeSurface | undefined>
  openModeling: () => void
}

export function FeatureTreeEditorView({
  context,
}: {
  context: FeatureTreeEditorContext
}) {
  useSignals()
  const surface = context.surface.value
  const Tree = surface?.tree.value
  if (surface && Tree)
    return (
      <div className="relative flex min-h-0 min-w-0 flex-1">
        <Tree
          execution={surface.execution}
          fileOperations={surface.fileOperations}
          openModeling={context.openModeling}
        />
      </div>
    )

  const state = surface?.execution.value
  const operations = state?.operations
  const parse =
    surface && featureTreeParseNotice(surface.execution, surface.revealSource)
  return (
    <section
      aria-label="Feature Tree"
      className="min-h-0 min-w-0 flex-1 overflow-auto p-3"
    >
      {parse && <ParseFailureNotice {...parse} />}
      {state?.error && !parse && (
        <p role="status" className="mb-2 text-sm">
          {state.error.message}
        </p>
      )}
      {state?.running && (
        <p role="status" className="mb-2 text-sm">
          Updating feature tree…
        </p>
      )}
      {operations && (
        <Suspense fallback={null}>
          <FeatureTreeRows operations={operations} code={state.code} />
        </Suspense>
      )}
      <button type="button" onClick={context.openModeling}>
        Open Modeling
      </button>
    </section>
  )
}

/** A tab's modes share the Modeling instance retained by that tab. */
export function createFeatureTreeArea(
  openModeling: (instance: EditorAreaGroup) => void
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
      surface: slot(instance),
      openModeling: () => openModeling(instance),
    }))({
      id: 'kcl.feature-tree',
      label: 'Feature Tree',
      icon: 'model',
      matches: ({ languageId }) => languageId === 'kcl',
      priority: -130,
      Component: ({ context }) => (
        <>
          <AreaMenu>
            <Suspense fallback={null}>
              <FeatureTreeMenu />
            </Suspense>
          </AreaMenu>
          <FeatureTreeEditorView context={context} />
        </>
      ),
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
