import { createBillOfMaterialsCapability } from '@src/lib/billOfMaterials/executor'
import { executionContext } from '@src/lib/executors/context'
import {
  executorCapabilityFacet,
  observations as executorInputs,
} from '@src/lib/executors/registry/contract'
import { editorViewsFacet } from '@src/lib/editors/registry/contract'
import { defineEditorView } from '@src/lib/editors/views'
import { observations as projectInputs } from '@src/lib/projectSession/next/contract'
import { withProjectShellFeature } from '@src/lib/projectSession/next/feature'
import { observations as wasmInputs } from '@src/registry/contracts/wasm'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import { contribute, factory } from 'plankton'
import { createElement, lazy } from 'react'
import { legacyPane } from '@src/lib/billOfMaterials/registry/legacyPane'

const BillOfMaterialsView = lazy(
  () => import('@src/lib/billOfMaterials/BillOfMaterialsView')
)

const view = factory({
  dependencies: {
    wasm: wasmInputs,
    executors: executorInputs,
    projects: projectInputs,
  },
  create: ({ wasm, executors, projects }) => {
    const capability = createBillOfMaterialsCapability(wasm.wasmPromiseFacet)
    const bom = defineEditorView(
      executionContext(capability, () => executors.executorsService.required())
    )({
      id: 'kcl.bill-of-materials',
      label: 'Bill of materials',
      matches: '.kcl',
      priority: -200,
      Component: ({ active, context }) =>
        createElement(BillOfMaterialsView, {
          active,
          executor: context.executor,
          getProject: () =>
            projects.projectSessionService.current.value?.currentProject.value,
          capability,
        }),
    })
    return {
      items: [
        contribute(executorCapabilityFacet, () => capability),
        contribute(editorViewsFacet, () => bom),
      ],
    }
  },
})

export default createZdsPlugin({
  id: 'billOfMaterials',
  title: 'Bill of materials',
  description:
    'Count imported KCL parts and print the assembly’s bill of materials.',
  defaultSetting: 'off',
  activationSetting: {
    category: 'plugins',
    settingName: 'billOfMaterials',
    title: 'Bill of materials',
    description: 'Show the bill of materials view for KCL files.',
    hideOnLevel: 'project',
    userToml: { sectionKey: 'plugins', tomlKey: 'billOfMaterials' },
  },
  items: [legacyPane, withProjectShellFeature(view, 'bill-of-materials')],
})
