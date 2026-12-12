import { contribute, factory } from '../core/architecture.ts'
import { fileWorkspaces, folderWorkspaces } from '../resource-workspaces/contract.ts'
import type { FileWorkspaceType, FolderWorkspaceType } from '../resource-workspaces/contract.ts'
import { mainKcl, selectEntrypoint } from './entrypoint.ts'
import { projectManifest, projectMetadata } from './metadata/extension.ts'

const kcl: FileWorkspaceType = {
  id: 'zoo-kcl', label: 'KCL file', priority: 20, matches: '.kcl',
  layout: {
    kind: 'split', id: 'kcl-model-and-source', orientation: 'horizontal', ratio: .4,
    first: { kind: 'area', id: 'kcl-source', areaType: 'code-editor' },
    second: { kind: 'area', id: 'kcl-viewport', areaType: 'kcl-modeling' },
  },
}

export const zooProjectExtension = factory({
  dependencies: { projectMetadata },
  create({ projectMetadata }) {
    const project: FolderWorkspaceType = {
      id: 'zoo-project', label: 'Zoo project', priority: 20,
      async matches(folder) {
        if (folder.origin === 'zoo-cloud') return true
        const entries = await folder.list()
        return !!(projectManifest(entries) || mainKcl(entries))
      },
      async entrypoint(folder) {
        const entries = await folder.list()
        const { defaultFile } = await projectMetadata.read(folder, entries)
        return selectEntrypoint(folder, entries, defaultFile)
      },
      layout: { kind: 'area', id: 'project-folder', areaType: 'folder-browser' },
    }
    return {
      exports: undefined,
      items: [contribute(folderWorkspaces, project), contribute(fileWorkspaces, kcl)],
    }
  },
})
