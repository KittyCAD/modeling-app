import { useSignals } from '@preact/signals-react/runtime'
import { ExperimentalFeaturesMenuView } from '@src/lib/kcl/modeling/ExperimentalFeaturesMenuView'
import { setViewExperimentalFeatures } from '@src/lib/kcl/modeling/viewCommands'
import { DEFAULT_EXPERIMENTAL_FEATURES } from '@src/lib/constants'
import type { ModelingViewContext } from '@src/lib/kcl/registry/contract'

/** A Modeling status contribution edits its owning editor, regardless of which view has focus. */
export function ExperimentalFeaturesItem({
  context,
}: {
  context: ModelingViewContext
}) {
  useSignals()
  const scene = context.session.resource.value
  return (
    <ExperimentalFeaturesMenuView
      currentLevel={
        scene?.runtime.fileSettings.value.experimentalFeatures ??
        DEFAULT_EXPERIMENTAL_FEATURES
      }
      disabled={
        !scene ||
        context.executor.editor.readOnly.value ||
        scene.runtime.executing.value ||
        context.viewExecution.state.value.running
      }
      onLevelChange={(level) =>
        setViewExperimentalFeatures(context.executor.editor, context, level)
      }
    />
  )
}
