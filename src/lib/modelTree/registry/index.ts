import type { Feature } from '@kittycad/lib'
import { computed } from '@preact/signals-core'
import {
  executorCapabilityFacet,
  executorsService,
} from '@src/lib/executors/registry/contract'
import { editorGeometryService } from '@src/lib/kcl/registry/contract'
import { createIfcExecutor } from '@src/lib/modelTree/executor'
import { legacyModelTreeExtension } from '@src/lib/modelTree/registry/legacyRegistry'
import { withUserFeature } from '@src/lib/projectSession/next/feature'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import { observeService } from '@src/registry/inputs'
import { contribute, factory } from 'plankton'

const pluginId = 'ifc-model-tree'
export const ifcFeature = 'ifc_model_tree' satisfies Feature

const modelTreeExecutor = factory({
  dependencies: {
    geometry: observeService(editorGeometryService),
    executors: observeService(executorsService),
  },
  create: ({ geometry, executors }) => {
    const tree = computed(() =>
      createIfcExecutor(geometry.current.value?.acquire, () =>
        executors.required()
      )
    )
    return {
      items: [
        contribute(executorCapabilityFacet, () => tree.value.capability),
        contribute(workspaceAreasFacet, () => tree.value.area),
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
    withUserFeature([legacyModelTreeExtension, modelTreeExecutor], ifcFeature),
  ],
})
