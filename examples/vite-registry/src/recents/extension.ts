import { effect } from '@preact/signals-core'
import { contribute, factory } from '../core/architecture.ts'
import { menuButton } from '../layout/menu.ts'
import type { AreaType } from '../layout/contract.ts'
import { workspace } from '../workspace/contract.ts'
import type { Recents } from './model.ts'

const kinds = { file: 'File', folder: 'Folder', 'cloud-project': 'Cloud project' }

export function createRecentsExtension(recents: Recents) {
  const area: AreaType = {
    id: 'recent-resources',
    label: 'Recents',
    scope: 'global',
    mount(host) {
      const panel = document.createElement('div')
      panel.className = 'guest-panel'
      const actions = document.createElement('div')
      actions.className = 'guest-actions'
      const files = document.createElement('input')
      files.type = 'file'
      files.multiple = true
      files.hidden = true
      files.setAttribute('aria-label', 'Select files')
      const folder = document.createElement('input')
      folder.type = 'file'
      folder.multiple = true
      folder.setAttribute('webkitdirectory', '')
      folder.hidden = true
      folder.setAttribute('aria-label', 'Select folder')
      const list = document.createElement('ul')
      list.className = 'recent-resources'
      list.setAttribute('aria-label', 'Recently opened')
      const empty = document.createElement('p')
      empty.textContent = 'No recent files or folders.'
      actions.append(menuButton('Open files', () => files.click()), menuButton('Open folder', () => folder.click()))
      panel.append(actions, files, folder, empty, list)
      host.append(panel)

      files.addEventListener('change', () => {
        for (const file of Array.from(files.files ?? [])) {
          recents.recordOpen({
            id: `${file.name}:${file.size}:${file.lastModified}`,
            name: file.name,
            kind: 'file',
          })
        }
        files.value = ''
      })
      folder.addEventListener('change', () => {
        const first = folder.files?.item(0)
        const name = first?.webkitRelativePath.split('/')[0]
        if (name) recents.recordOpen({ id: name, name, kind: 'folder' })
        folder.value = ''
      })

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
      ],
    }),
  })
}
