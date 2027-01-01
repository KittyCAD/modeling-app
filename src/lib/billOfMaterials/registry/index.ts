import { createBillOfMaterialsCapability } from '@src/lib/billOfMaterials/executor'
import { diagnosticSources } from '@src/lib/editorProblems/registry/contract'
import { executionContext } from '@src/lib/executors/context'
import {
  executorCapabilityFacet,
  observations as executorInputs,
} from '@src/lib/executors/registry/contract'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import { defineEditorArea } from '@src/lib/editors/areas'
import { observations as projectInputs } from '@src/lib/projectSession/next/contract'
import { observations as wasmInputs } from '@src/registry/contracts/wasm'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import { observe } from '@src/registry/inputs'
import { contribute, factory } from 'plankton'
import { createElement, lazy } from 'react'

const title = 'Bill of Materials (BOM)'
const BillOfMaterialsView = lazy(
  () => import('@src/lib/billOfMaterials/BillOfMaterialsView')
)

const fileArea = factory({
  dependencies: {
    wasm: wasmInputs,
    executors: executorInputs,
    projects: projectInputs,
    reports: observe(diagnosticSources),
  },
  create: ({ wasm, executors, projects, reports }) => {
    const capability = createBillOfMaterialsCapability(wasm.wasmPromiseFacet)
    const bom = defineEditorArea(
      executionContext(capability, () => executors.executorsService.required())
    )({
      id: capability.id,
      label: title,
      icon: 'clipboard',
      matches: '.kcl',
      priority: -200,
      Component: ({ active, context, instance }) =>
        createElement(BillOfMaterialsView, {
          active,
          executor: context.executor,
          hasErrors: () =>
            reports
              .value(instance)
              .problems.some(({ severity }) => severity === 'error'),
          getProject: () =>
            projects.projectSessionService.current.value?.currentProject.value,
          capability,
        }),
    })
    return {
      items: [
        contribute(executorCapabilityFacet, () => capability),
        contribute(workspaceAreasFacet, () => bom),
      ],
    }
  },
})

export default createZdsPlugin({
  id: 'billOfMaterials',
  title,
  description:
    'BOM reports list imported KCL parts and their quantities in a printable table.',
  defaultSetting: 'off',
  activationSetting: {
    category: 'plugins',
    settingName: 'billOfMaterials',
    title,
    description: 'Show the bill of materials for KCL files.',
    hideOnLevel: 'project',
    userToml: { sectionKey: 'plugins', tomlKey: 'billOfMaterials' },
  },
  items: [fileArea],
})
