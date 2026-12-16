import { computed } from '@preact/signals-core'
import { uuidv4 } from '@src/lib/utils'
import { resetCameraPosition } from '@src/lib/resetCameraPosition'
import type { SceneInfra } from '@src/clientSideScene/sceneInfra'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'
import type { ScenePresentationPreferences } from '@src/lib/kcl/scene/presentationPreferences'
import type { CadViewControlHost } from '@src/lib/cadViewport/CadViewControls'

export function createViewControls(
  sceneInfra: Pick<SceneInfra, 'camControls'>,
  settings: SettingsRegistryService,
  preferences: ScenePresentationPreferences
): CadViewControlHost {
  return {
    id: uuidv4(),
    sceneInfra,
    theme: computed(() => preferences.appearance.value.theme),
    gizmoType: computed(
      () => settings.current.value.modeling.gizmoType.currentSignal.value
    ),
    toggleGizmo: () =>
      settings.send({
        type: 'set.modeling.gizmoType',
        data: {
          level: 'user',
          value:
            settings.current.peek().modeling.gizmoType.current === 'axis'
              ? 'cube'
              : 'axis',
        },
      }),
    reset: () =>
      resetCameraPosition({ sceneInfra, settingsActor: settings.actor }),
  }
}
