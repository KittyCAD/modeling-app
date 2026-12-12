import { layoutIcon } from '../layout/icons.ts'
import { effect } from '@preact/signals-core'
import { contribute, factory } from '../core/architecture.ts'
import { menuButton } from '../layout/menu.ts'
import type { FileSystemService, Resource } from '../file-system/contract.ts'
import type { ResourceWorkspaceService } from '../resource-workspaces/contract.ts'
import type { AreaType } from '../layout/contract.ts'
import { workspace } from '../workspace/contract.ts'
import type { CloudAccount } from '../layout/pin-reference.ts'
import { visibleRecent } from './model.ts'
import type { OpenedResource, Recents } from './model.ts'

const kinds = { file: 'File', folder: 'Folder', 'cloud-project': 'Cloud project' }

export function createRecentsExtension(
  recents: Recents,
  getFileSystem: () => FileSystemService,
  resources: ResourceWorkspaceService,
  report: (error: unknown) => void,
  account: () => CloudAccount | undefined,
  reopenCloud: (item: NonNullable<OpenedResource['cloud']>, signal: AbortSignal) => Promise<Resource>,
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

  function openSelection(selected: readonly Resource[]) {
    for (const resource of selected.slice(1)) recents.recordOpen(resource, resource)
    if (selected[0]) return resources.open(selected[0])
  }

  function pickerError(error: unknown, fallback: () => void) {
    if (error instanceof DOMException && error.name === 'AbortError') return
    if (error instanceof DOMException && error.name === 'SecurityError') fallback()
    else report(error)
  }

  files.addEventListener('change', () => {
    try {
      const selected = Array.from(files.files ?? [], (file) => getFileSystem().file(file))
      void openSelection(selected)?.catch(report)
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
  function openFiles() {
    const native = getFileSystem().pickFiles?.(window)
    if (native) void native.then(openSelection).catch((error) => pickerError(error, () => files.click()))
    else files.click()
  }
  function openFolder() {
    const native = getFileSystem().pickFolder?.(window)
    if (native) void native.then((resource) => resources.open(resource)).catch((error) => pickerError(error, () => folder.click()))
    else folder.click()
  }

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
        const current = account()
        const entries = recents.items.value.filter((entry) => visibleRecent(entry, current))
        empty.hidden = entries.length > 0
        list.replaceChildren(...entries.map((entry) => {
          const item = document.createElement('li')
          const itemResource = recents.localResource(entry)
          const cloud = entry.cloud
          const open = cloud
            ? () => { void resources.openFrom((signal) => reopenCloud(cloud, signal)).catch(report) }
            : itemResource ? () => { void resources.open(itemResource).catch(report) } : undefined
          const name = open ? menuButton(entry.name, open) : document.createElement('span')
          if (!open) name.textContent = entry.name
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
