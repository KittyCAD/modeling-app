import { layoutIcon } from '../layout/icons.ts'
import { effect } from '@preact/signals-core'
import { contribute, factory } from '../core/architecture.ts'
import { menuButton } from '../layout/menu.ts'
import type { FileSystemService } from '../file-system/contract.ts'
import type { ResourceWorkspaceService } from '../resource-workspaces/contract.ts'
import type { AreaType } from '../layout/contract.ts'
import { workspace } from '../workspace/contract.ts'
import type { Recents } from './model.ts'

const kinds = { file: 'File', folder: 'Folder', 'cloud-project': 'Cloud project' }

export function createRecentsExtension(
  recents: Recents,
  getFileSystem: () => FileSystemService,
  resources: ResourceWorkspaceService,
  report: (error: unknown) => void,
) {
  const files = document.createElement('input')
  files.type = 'file'
  files.multiple = true
  files.setAttribute('aria-label', 'Select files')
  const folder = document.createElement('input')
  folder.type = 'file'
  folder.multiple = true
  folder.setAttribute('webkitdirectory', '')
  folder.setAttribute('aria-label', 'Select folder')
  const pickers = document.createElement('div')
  pickers.hidden = true
  pickers.append(files, folder)

  files.addEventListener('change', () => {
    try {
      const selected = Array.from(files.files ?? [], (file) => getFileSystem().file(file))
      for (const resource of selected.slice(1)) recents.recordOpen(resource)
      if (selected[0]) void resources.open(selected[0]).catch(report)
    } catch (error) {
      report(error)
    } finally {
      files.value = ''
    }
  })
  folder.addEventListener('change', () => {
    try {
      const selected = getFileSystem().folder(Array.from(folder.files ?? []))
      if (selected) void resources.open(selected).catch(report)
    } catch (error) {
      report(error)
    } finally {
      folder.value = ''
    }
  })
  const openFiles = () => files.click()
  const openFolder = () => folder.click()

  const area: AreaType = {
    id: 'recent-resources',
    label: 'Recents', icon: layoutIcon('recent'),
    scope: 'global',
    mount(host) {
      const panel = document.createElement('div')
      panel.className = 'guest-panel'
      const actions = document.createElement('div')
      actions.className = 'guest-actions'
      const list = document.createElement('ul')
      list.className = 'recent-resources'
      list.setAttribute('aria-label', 'Recently opened')
      const empty = document.createElement('p')
      empty.textContent = 'No recent files or folders.'
      actions.append(menuButton('Open files', openFiles), menuButton('Open folder', openFolder))
      panel.append(actions, empty, list)
      host.append(panel)

      return effect(() => {
        const entries = recents.items.value
        empty.hidden = entries.length > 0
        list.replaceChildren(...entries.map((entry) => {
          const item = document.createElement('li')
          const name = document.createElement('span')
          name.textContent = entry.name
          const kind = document.createElement('small')
          kind.textContent = kinds[entry.kind]
          item.append(name, kind)
          return item
        }))
      })
    },
  }
  return factory({
    create: () => ({
      exports: undefined,
      items: [
        contribute(workspace.recentsService, { items: recents.items, recordOpen: recents.recordOpen }),
        contribute(workspace.areaTypes, area),
        contribute(workspace.header, { id: 'local-pickers', label: 'Local pickers', element: pickers }),
        contribute(workspace.commands, { id: 'local.open-files', title: 'Open local files', run: openFiles }),
        contribute(workspace.commands, { id: 'local.open-folder', title: 'Open local folder', run: openFolder }),
      ],
    }),
  })
}
