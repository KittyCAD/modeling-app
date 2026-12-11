import { parse } from 'smol-toml'
import { contribute, factory } from '../core/architecture.ts'
import { FileTooLarge } from '../file-system/contract.ts'
import { fileWorkspaces, folderWorkspaces } from '../resource-workspaces/contract.ts'
import type { FileWorkspaceType, FolderWorkspaceType } from '../resource-workspaces/contract.ts'

const project: FolderWorkspaceType = {
  id: 'zoo-project', label: 'Zoo project', priority: 20,
  async matches(folder) {
    if (folder.origin === 'zoo-cloud') return true
    const entries = await folder.list()
    const manifest = entries.find(({ kind, name }) => kind === 'file' && name.toLowerCase() === 'project.toml')
    if (!manifest) {
      return entries.some(({ kind, name }) => kind === 'file' && name.toLowerCase() === 'main.kcl')
    }
    let contents: string
    try {
      contents = await folder.readText([manifest.name])
    } catch (error) {
      if (error instanceof FileTooLarge) return false
      throw error
    }
    try {
      const configuration = parse(contents)
      return typeof configuration.default_file === 'string' && configuration.default_file.toLowerCase().endsWith('.kcl')
    } catch {
      return false
    }
  },
  layout: { kind: 'area', id: 'project-folder', areaType: 'folder-browser' },
}

const kcl: FileWorkspaceType = {
  id: 'zoo-kcl', label: 'KCL file', priority: 20, matches: '.kcl',
  layout: { kind: 'area', id: 'kcl-source', areaType: 'file-preview' },
}

export const zooProjectExtension = factory({
  create: () => ({
    exports: undefined,
    items: [contribute(folderWorkspaces, project), contribute(fileWorkspaces, kcl)],
  }),
})
