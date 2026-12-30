// The read-only tree first renders when the scene disconnects, often offline.
import { getActionButtonClasses } from '@src/components/actionButtonStyles'
import { featureTreeOperationCount } from '@src/lib/kcl/featureTree/rows'
import { FeatureTreeRows } from '@src/lib/kcl/featureTree/FeatureTreeRows'
import { featureTreeParseNotice } from '@src/lib/kcl/featureTree/modelingDiagnostics'
import { ParseFailureNotice } from '@src/lib/kcl/featureTree/ParseFailureNotice'
import type { ReadonlySignal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import type { ModelingFeatureTreeSurface } from '@src/lib/kcl/featureTree/editorView'

interface FeatureTreeEditorContext {
  surface: ReadonlySignal<ModelingFeatureTreeSurface | undefined>
  modelingOpen: ReadonlySignal<boolean>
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
      aria-busy={state?.running}
      className="min-h-0 min-w-0 flex-1 overflow-auto p-3"
    >
      {state?.running && (
        <p role="status" className="mb-2 text-sm">
          Updating feature tree…
        </p>
      )}
      {parse && operations && (
        <ParseFailureNotice
          {...parse}
          hasReference={featureTreeOperationCount(operations) > 0}
        />
      )}
      {operations && (
        <FeatureTreeRows
          program={state.program}
          operations={operations}
          code={state.code}
        />
      )}
      {!context.modelingOpen.value && (
        <button
          type="button"
          className={getActionButtonClasses({ variant: 'primary', size: 'sm' })}
          onClick={context.openModeling}
        >
          Open Modeling
        </button>
      )}
    </section>
  )
}
