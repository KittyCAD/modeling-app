import { contribute, factory } from 'plankton'
import { editorViewsFacet } from '@src/lib/editors/registry/contract'
import {
  executorCapabilityFacet,
  observations as executors,
} from '@src/lib/executors/registry/contract'
import type { KclExecutionCapability } from '@src/lib/kcl/execution/executor'
import { renderCommands } from '@src/lib/kcl/registry/renderCommands'
import { kclExecutionSettingsFactory } from '@src/lib/kcl/scene/executionSettingsRegistry'
import { withProjectShellFeature } from '@src/lib/projectSession/next/feature'
import { observations as auth } from '@src/registry/contracts/auth'
import { observations as settings } from '@src/registry/contracts/settings'
import { observations as wasm } from '@src/registry/contracts/wasm'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import { legacyModelTreeExtension } from './legacyRegistry'
import { createIfcExecutor } from './executor'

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
        contribute(editorViewsFacet, () => tree.view),
      ],
    }
  },
})

export default createZdsPlugin({
  id: 'ifc-model-tree',
  title: 'IFC Model Tree',
  description: 'Browse and edit the KCL model hierarchy and export it as IFC.',
  defaultSetting: 'off',
  items: [
    legacyModelTreeExtension,
    withProjectShellFeature(modelTreeExecutor, 'ifc-model-tree'),
  ],
})
