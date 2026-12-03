import { editorViewsFacet } from '@src/lib/editors/registry/contract'
import { defineEditorView } from '@src/lib/editors/views'
import {
  PROJECT_SHELL_FEATURE,
  withProjectShellFeature,
} from '@src/lib/projectSession/next/feature'
import { observations as wasmInputs } from '@src/registry/contracts/wasm'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import { contribute, factory } from 'plankton'
import { lazy } from 'react'

const BillOfMaterialsView = lazy(
  () => import('@src/lib/billOfMaterials/BillOfMaterialsView')
)

const view = factory({
  dependencies: { wasm: wasmInputs },
  create: ({ wasm }) => {
    const bom = defineEditorView(() => wasm.wasmPromiseFacet)({
      id: 'kcl.bill-of-materials',
      label: 'Bill of materials',
      matches: '.kcl',
      priority: -200,
      Component: BillOfMaterialsView,
    })
    return { items: [contribute(editorViewsFacet, () => bom)] }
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
    hideWithoutFeature: PROJECT_SHELL_FEATURE,
    userToml: { sectionKey: 'plugins', tomlKey: 'billOfMaterials' },
  },
  items: [withProjectShellFeature(view, 'bill-of-materials')],
})
