import { defineEditorArea } from '@src/lib/editors/areas'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import { contribute, factory } from 'plankton'
import { inputs, observeService } from '@src/registry/inputs'
import { modelingViewContextsService } from '@src/lib/kcl/registry/contract'
import { lazy } from 'react'

const title = 'Aircraft Designer'
const View = lazy(() => import('@src/lib/aircraft/AircraftDesigner'))

const controls = factory({
  key: 'aircraft.controls',
  dependencies: {
    views: inputs({ models: observeService(modelingViewContextsService) }),
  },
  create: ({ views }) => {
    const designer = defineEditorArea(({ editor }) => () => {
      const contexts = views.models.current.value?.value
      return [...(contexts?.values() ?? [])].filter(
        (view) =>
          view.executor.editor === editor &&
          view.interactions.active.value?.id !== 'kcl.sketch'
      )
    })({
      id: 'kcl.aircraft',
      label: title,
      icon: 'plane',
      matches: '.kcl',
      priority: -210,
      Component: View,
    })
    return { items: [contribute(workspaceAreasFacet, () => designer)] }
  },
})

export default createZdsPlugin({
  id: 'aircraftDesigner',
  title,
  description:
    'Compare NACA airfoils, estimate cruise performance and create a parametric aircraft in KCL.',
  defaultSetting: 'off',
  activationSetting: {
    category: 'plugins',
    settingName: 'aircraftDesigner',
    title,
    description: 'Add aircraft controls to the Area picker for KCL files.',
    hideOnLevel: 'project',
    userToml: { sectionKey: 'plugins', tomlKey: 'aircraftDesigner' },
  },
  items: [controls],
})
