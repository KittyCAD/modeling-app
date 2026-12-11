import { contribute, factory } from 'plankton'
import { editorViewsFacet } from '@src/lib/editors/registry/contract'
import {
  executorCapabilityFacet,
  observations as executors,
} from '@src/lib/executors/registry/contract'
import { legacyModelTreeExtension } from '@src/lib/ifcSpike/legacyRegistry'
import { createIfcExecutor } from '@src/lib/ifcSpike/registry'
import { renderCommands } from '@src/lib/kcl/registry/renderCommands'
import { kclSources } from '@src/lib/kcl/registry/sources'
import { kclExecutionSettingsFactory } from '@src/lib/kcl/scene/executionSettingsRegistry'
import { withProjectShellFeature } from '@src/lib/projectSession/next/feature'
import { observations as auth } from '@src/registry/contracts/auth'
import { observations as settings } from '@src/registry/contracts/settings'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'

const modelTreeExecutor = factory({
  dependencies: {
    executors,
    sources: kclSources,
    render: renderCommands,
    nativeSettings: kclExecutionSettingsFactory,
    auth,
    settings,
  },
  create: ({ executors, sources, render, nativeSettings, auth, settings }) => {
    const tree = createIfcExecutor(
      () => executors.executorsService.required(),
      {
        captureSources: sources.captureSources,
        revision: sources.revision,
        wasm: sources.getWasm,
        attachRender: render.attach,
        nativeSettings,
        settings: () => settings.settingsService.required(),
        token: () => auth.authService.current.value?.token.peek(),
      }
    )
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
