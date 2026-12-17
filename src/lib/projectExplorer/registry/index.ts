import { fileTreeAutomation } from '@src/lib/projectExplorer/areaAutomation'
import { createElement } from 'react'
import { contribute } from 'plankton'
import { withProjectShellFeature } from '@src/lib/projectSession/next/feature'
import {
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

const projectFilesArea: AreaContribution = {
  id: 'files',
  zookeeper: fileTreeAutomation,
  scope: 'project',
  label: 'Project Files',
  icon: 'folder',
  Component: ({ Files, active }) => createElement(Files, { active }),
}

export default factory({
  key: 'project-explorer.area',
  dependencies: {
    observed: inputs({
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
    function ProjectFiles({ opening, active, openFile }: ProjectAreaProps) {
      useSignals()
      const wasm = observed.wasm.value
      if (!wasm) return null
      return createElement(Pane, {
        session: opening,
        openFile,
        active,
        wasm,
        editors: observed.editors.required(),
        projects: observed.projects.required(),
        commands: observed.commands.required(),
        settings: observed.settings.required(),
        files: observed.files.required(),
        keymap: observed.keymap.current.value,
        save: observed.save.current.value,
        history: observed.history.current.value?.forSession(opening),
        storage: observed.storage.value
          .map((resolve) => resolve(opening.project.value.contents.path))
          .find(Boolean),
        rowItems: observed.rowItems.value,
        getImportAction: (target) =>
          observed.models.current.value?.value.get(target)?.importFile,
      })
    }
    return {
      items: [
        contribute(workspaceAreasFacet, () => ({
          id: 'files',
          scope: 'project' as const,
          label: 'Project Files',
          icon: 'folder' as const,
          Component: ProjectFiles,
        })),
      ],
    }
  },
})
