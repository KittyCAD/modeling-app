import { factory, provide } from 'plankton'
import { observe } from '@src/registry/inputs'
import { observations as settingsObservations } from '@src/lib/settings/registry/contract'
import { createSceneExecutionSettings } from '@src/lib/kcl/scene/executionSettings'
import {
  kclExecutionInputsFacet,
  kclExecutionSettingsService,
  provideKclExecutionInput,
  type KclExecutionInput,
} from '@src/lib/kcl/scene/executionSettingsContract'

/** Visual settings update the live scene. Only unit changes require new geometry. */
export const coreKclExecutionInputDefinitions: readonly KclExecutionInput[] = [
  {
    id: 'modeling.defaultUnit',
    read: (s) => s.modeling.defaultUnit.currentSignal.value,
    refresh: 'execute',
  },
]
export const coreKclExecutionInputs = coreKclExecutionInputDefinitions.map(
  provideKclExecutionInput
)
export const kclExecutionSettingsFactory = factory({
  key: 'kcl.execution-settings',
  dependencies: {
    settings: settingsObservations,
    inputs: observe(kclExecutionInputsFacet),
  },
  create: ({ settings, inputs }) => {
    const execution = createSceneExecutionSettings(
      () => settings.settingsService.required().current.value,
      inputs
    )
    return {
      exports: execution,
      items: [provide(kclExecutionSettingsService, execution)],
    }
  },
})
export const kclExecutionSettingsExtension = [
  coreKclExecutionInputs,
  kclExecutionSettingsFactory,
]
