import type { ProjectFileInputs } from '@src/lib/projectSession/next/ProjectFilesPane'
import type { StatusContext } from '@src/lib/workspaces/WorkspaceStatus'
import { statusBarGlobalItemsFacet } from '@src/lib/statusBar/registry/contract'
import { SelectedFileStatus } from '@src/lib/projectExplorer/SelectedFileStatus'
import { ScopeLabel } from '@src/lib/statusBar/StatusBar'
import {
  companionsFacet,
  type Companion,
} from '@src/lib/workspaces/registry/companions'

import { fileTreeAutomation } from '@src/lib/projectExplorer/areaAutomation'
import { lazy, createElement } from 'react'
import { contribute, factory } from 'plankton'
import { useSignals } from '@preact/signals-react/runtime'
import { inputs, observe, observeService } from '@src/registry/inputs'
import {
  workspaceTabsService,
  workspaceAreasFacet,
  type ProjectAreaProps,
} from '@src/lib/workspaces/registry/contract'
import { editorsService } from '@src/lib/editors/registry/contract'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { projectHistoryService } from '@src/lib/projectSession/next/history'
import { projectStorageProvidersFacet } from '@src/lib/projectSession/storage'
import { editorSaveService } from '@src/lib/save/registry/contract'
import { modelingViewContextsService } from '@src/lib/kcl/registry/contract'
import { wasmPromiseFacet } from '@src/registry/contracts/wasm'
import { projectExplorerRowContextMenuItemsFacet } from '@src/registry/contracts/projectExplorer'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { commandSystemService } from '@src/registry/contracts/commands'
import { settingsService } from '@src/registry/contracts/settings'
import { keymapService } from '@src/registry/contracts/keymap'

const OpenProjectsButton = lazy(
  () => import('@src/lib/designAreas/OpenProjectsButton')
)

const Pane = lazy(async () => ({
  default: (await import('@src/lib/projectSession/next/ProjectFilesPane'))
    .ProjectFilesPane,
}))

export default factory({
  key: 'project-explorer.area',
  dependencies: {
    observed: inputs({
      tabs: observeService(workspaceTabsService),
      wasm: observe(wasmPromiseFacet),
      editors: observeService(editorsService),
      projects: observeService(projectSessionService),
      commands: observeService(commandSystemService),
      settings: observeService(settingsService),
      files: observeService(fileOperationsService),
      keymap: observeService(keymapService),
      save: observeService(editorSaveService),
      history: observeService(projectHistoryService),
      storage: observe(projectStorageProvidersFacet),
      rowItems: observe(projectExplorerRowContextMenuItemsFacet),
      models: observeService(modelingViewContextsService),
    }),
  },
  create: ({ observed }) => {
    function fileInputs({
      opening,
      active,
      openFile,
    }: ProjectAreaProps): ProjectFileInputs | undefined {
      const wasm = observed.wasm.value
      if (!wasm) return
      return {
        session: opening,
        activeTab: observed.tabs.current.value?.activeId,
        openFile,
        active,
        wasm,
        editors: observed.editors.required(),
        projects: observed.projects.required(),
        settings: observed.settings.required(),
        files: observed.files.required(),
        storage: observed.storage.value
          .map((resolve) => resolve(opening.project.value.contents.path))
          .find(Boolean),
        getImportAction: (target) =>
          observed.models.current.value?.value.get(target)?.importFile,
      }
    }
    function ProjectFiles(props: ProjectAreaProps) {
      useSignals()
      const inputs = fileInputs(props)
      if (!inputs) return null
      return createElement(Pane, {
        ...inputs,
        commands: observed.commands.required(),
        keymap: observed.keymap.current.value,
        save: observed.save.current.value,
        history: observed.history.current.value?.forSession(props.opening),
        rowItems: observed.rowItems.value,
      })
    }
    const filesArea = {
      id: 'files',
      Unbound: () =>
        createElement(
          'p',
          {
            className:
              'm-auto flex min-h-0 flex-col items-center gap-3 overflow-auto p-4 text-center text-sm text-2',
          },
          'Select a project to browse its files.',
          createElement(OpenProjectsButton)
        ),
      zookeeper: fileTreeAutomation,
      scope: 'project' as const,
      label: 'Project Files',
      icon: 'folder' as const,
      Component: ProjectFiles,
    }
    function ProjectStatus({ workspace }: { workspace?: StatusContext }) {
      useSignals()
      const tabs = observed.tabs.current.value
      const opening = observed.projects.current.value?.currentSession.value
      const selected = tabs?.selection.value
      const tab = tabs?.items.value.find(
        (item) => item.id === tabs.activeId.value
      )
      if (
        !selected ||
        !tab ||
        tab.scope === 'global' ||
        !tab.file ||
        tab.id !== selected.tabId ||
        tab.opening !== opening
      )
        return opening
          ? createElement(ScopeLabel, {
              project: opening.project.value.metadata.title,
            })
          : null
      return createElement(SelectedFileStatus, {
        tab,
        inputs: fileInputs({
          opening,
          active: workspace?.active,
          openFile: selected.openFile,
        }),
        project: opening.project.value.metadata.title,
        file: tab.file,
        arrangement: selected.arrangement,
        filesArea,
      })
    }
    return {
      items: [
        contribute(
          companionsFacet,
          (): Companion => ({
            id: 'files.project',
            scope: 'project',
            areaType: 'files',
            label: 'Project name',
            present: (opening) => ({
              icon: 'folder',
              label: opening.project.value.metadata.title,
              detail: 'Reveal Files',
            }),
          })
        ),
        contribute(workspaceAreasFacet, () => filesArea),
        contribute(statusBarGlobalItemsFacet, () => ({
          id: 'selected-file',
          order: -100,
          scopes: ['project'],
          arrangement: { label: 'Project context', icon: 'file' as const },
          component: (props) => createElement(ProjectStatus, props),
        })),
      ],
    }
  },
})
