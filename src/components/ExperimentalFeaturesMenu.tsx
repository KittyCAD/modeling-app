import { ExperimentalFeaturesMenuView } from '@src/lib/kcl/modeling/ExperimentalFeaturesMenuView'
import { setLegacyExperimentalFeatures } from '@src/lib/kcl/modeling/legacyExperimentalFeatures'
import { useSingletons } from '@src/lib/boot'
import { DEFAULT_EXPERIMENTAL_FEATURES } from '@src/lib/constants'

/** Legacy adapter; settings changes go through the document's history and save path. */
export function ExperimentalFeaturesMenu() {
  const { kclManager } = useSingletons()
  return (
    <ExperimentalFeaturesMenuView
      currentLevel={
        kclManager.fileSettings.experimentalFeatures ??
        DEFAULT_EXPERIMENTAL_FEATURES
      }
      onLevelChange={(level) =>
        setLegacyExperimentalFeatures(kclManager, level)
      }
    />
  )
}
