import type { Feature } from '@kittycad/lib'
import { contribute, factory } from 'plankton'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import {
  executorCapabilityFacet,
  observations as executors,
} from '@src/lib/executors/registry/contract'
import type { KclExecutionCapability } from '@src/lib/kcl/execution/executor'
import { renderCommands } from '@src/lib/kcl/registry/renderCommands'
import { kclExecutionSettingsFactory } from '@src/lib/kcl/scene/executionSettingsRegistry'
import {
  withProjectShellFeature,
  withUserFeature,
} from '@src/lib/projectSession/next/feature'
import { observations as auth } from '@src/lib/auth/registry/contract'
import { observations as settings } from '@src/registry/contracts/settings'
import { observations as wasm } from '@src/registry/contracts/wasm'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import { legacyModelTreeExtension } from '@src/lib/modelTree/registry/legacyRegistry'
import { createIfcExecutor } from '@src/lib/modelTree/executor'

const pluginId = 'ifc-model-tree'
export const ifcFeature = 'ifc_model_tree' satisfies Feature

const modelTreeExecutor = factory({
  dependencies: {
    executors,
    render: renderCommands,
    nativeSettings: kclExecutionSettingsFactory,
    auth,
    settings,
    wasm,
  },
  create: ({ executors, render, nativeSettings, auth, settings, wasm }) => {
    const tree = createIfcExecutor({
      getExecutors: () => executors.executorsService.required(),
      getSource: () =>
        executors.executorCapabilityFacet.value.find(
          (cap): cap is KclExecutionCapability => cap.id === 'kcl.execution'
        ),
      wasm: () =>
        wasm.wasmPromiseFacet.value ??
        Promise.reject(new Error('KCL is unavailable')),
      attachRender: render.attach,
      nativeSettings,
      settings: () => settings.settingsService.required(),
      token: () => auth.authService.current.value?.token.peek(),
    })
    return {
      items: [
        contribute(executorCapabilityFacet, () => tree.capability),
        contribute(workspaceAreasFacet, () => tree.area),
      ],
    }
  },
})

export default createZdsPlugin({
  id: pluginId,
  title: 'IFC Model Tree',
  description: 'Browse and edit the KCL model hierarchy and export it as IFC.',
  defaultSetting: 'off',
  activationSetting: {
    category: 'plugins',
    settingName: pluginId,
    description: 'Whether the IFC Model Tree plugin is enabled.',
    hideOnLevel: 'project',
    userToml: { sectionKey: 'plugins', tomlKey: pluginId },
    hideWithoutFeature: ifcFeature,
    featurePolicy: { feature: ifcFeature, disableWithoutFeature: true },
  },
  items: [
    withUserFeature(
      [
        legacyModelTreeExtension,
        withProjectShellFeature(modelTreeExecutor, pluginId),
      ],
      ifcFeature
    ),
  ],
})
