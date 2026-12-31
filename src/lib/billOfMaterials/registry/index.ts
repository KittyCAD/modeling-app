import { createBillOfMaterialsCapability } from '@src/lib/billOfMaterials/executor'
import { executionContext } from '@src/lib/executors/context'
import {
  executorCapabilityFacet,
  observations as executorInputs,
} from '@src/lib/executors/registry/contract'
import {
  editorsService,
  type EditorAreaGroup,
} from '@src/lib/editors/registry/contract'
import { modelingViewContextsService } from '@src/lib/kcl/registry/contract'
import { diagnosticSources } from '@src/lib/editorProblems/registry/contract'
import { observe, observeService } from '@src/registry/inputs'
import {
  workspaceTabsService,
  workspaceAreasFacet,
} from '@src/lib/workspaces/registry/contract'
import { defineEditorArea } from '@src/lib/editors/areas'
import { observations as projectInputs } from '@src/lib/projectSession/next/contract'
import { observations as wasmInputs } from '@src/registry/contracts/wasm'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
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
    models: observeService(modelingViewContextsService),
    editors: observeService(editorsService),
    tabs: observeService(workspaceTabsService),
  },
  create: ({ wasm, executors, projects, models, editors, tabs, reports }) => {
    const capability = createBillOfMaterialsCapability(wasm.wasmPromiseFacet)
    const bom = defineEditorArea(
      executionContext(capability, () => executors.executorsService.required())
    )({
      id: capability.id,
      label: title,
      icon: 'clipboard',
      matches: '.kcl',
      priority: -200,
      Component: ({ active, context, instance, editor }) => {
        const opening = () => editors.current.value?.openingFor(editor)
        return createElement(BillOfMaterialsView, {
          active,
          executor: context.executor,
          getCapture: () => {
            const capture = executors.executorCapabilityFacet.value.find(
              (item) => item.id === 'kcl.execution'
            )
            return capture && context.executor.result(capture).value
          },
          hasErrors: (sources) => {
            const failed = (group: EditorAreaGroup) =>
              reports.value(group).problems.some((p) => p.severity === 'error')
            if (failed(instance)) return true
            const project = opening()
            if (!project || !sources.size) return false
            const groups = editors.current.value?.areaGroupsForProject(project)
            return (
              groups?.some((group) => {
                const path = group.editor.src.value
                return !!path && sources.has(path) && failed(group)
              }) ?? false
            )
          },
          getProject: () =>
            opening()?.project.value ??
            projects.projectSessionService.current.value?.currentProject.value,
          getOpenFile: () => {
            const workspace = tabs.current.value
            const selected = workspace?.selection.value
            const tab = workspace?.items.value.find(
              (item) => item.id === selected?.tabId
            )
            if (tab && tab.scope !== 'global' && tab.opening === opening())
              return selected?.openFile
          },
          getModeling: () => {
            const target =
              editors.current.value?.areaTarget(instance.id, 'kcl.modeling') ??
              instance
            return models.current.value?.value.get(target)
          },
          capability,
        })
      },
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
