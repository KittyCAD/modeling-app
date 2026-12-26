import type { Feature } from '@kittycad/lib'
import { computed } from '@preact/signals-core'
import { contribute, factory } from 'plankton'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import { executorCapabilityFacet } from '@src/lib/executors/registry/contract'
import { editorGeometryService } from '@src/lib/kcl/registry/contract'
import { withUserFeature } from '@src/lib/projectSession/next/feature'
import { observeService } from '@src/registry/inputs'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import { legacyModelTreeExtension } from '@src/lib/modelTree/registry/legacyRegistry'
import { createIfcExecutor } from '@src/lib/modelTree/executor'

const pluginId = 'ifc-model-tree'
export const ifcFeature = 'ifc_model_tree' satisfies Feature

const modelTreeExecutor = factory({
  dependencies: { geometry: observeService(editorGeometryService) },
  create: ({ geometry }) => {
    const tree = computed(() =>
      createIfcExecutor(geometry.current.value?.acquire)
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
