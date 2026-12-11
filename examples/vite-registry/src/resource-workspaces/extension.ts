import { layoutIcon } from '../layout/icons.ts'
import { contribute, factory } from '../core/architecture.ts'
import type { FileOperations, FolderResource, Resource } from '../file-system/contract.ts'
import type { AreaContext } from '../layout/contract.ts'
import type { LayoutNode } from '../layout/model.ts'
import { menuButton } from '../layout/menu.ts'
import { workspace } from '../workspace/contract.ts'
import { fileWorkspaces, folderWorkspaces, resourceWorkspaces } from './contract.ts'
import type { createResourceNavigation } from './navigation.ts'
import './style.css'

const folderLayout: LayoutNode = { kind: 'area', id: 'folder', areaType: 'folder-browser' }
const fileLayout: LayoutNode = { kind: 'area', id: 'file', areaType: 'file-preview' }

export function createResourceWorkspaceExtension(
  navigation: ReturnType<typeof createResourceNavigation>,
  operations: () => FileOperations,
) {
  const { service } = navigation
  const expandedFolders = new WeakMap<FolderResource['fs'], Set<string>>()

  function mountResource(host: HTMLElement, resource: Resource, { workspace: instance }: AreaContext) {
    const controller = new AbortController()
    const panel = document.createElement('section')
    const companion = instance.scope === 'file' && resource.kind === 'folder'
    panel.className = companion ? 'resource-panel resource-panel--tree' : 'resource-panel'
    const name = document.createElement('h2')
    name.textContent = resource.name
    const ownsResource = instance.scope !== 'global' && instance.resource === resource
    const notice = document.createElement('p')
    notice.setAttribute('role', 'status')
    panel.append(name)
    if (!companion && ownsResource) {
      const type = document.createElement('p')
      type.textContent = instance.typeLabel
      panel.append(type)
    }
    panel.append(notice)
    host.append(panel)

    function report(error: unknown) {
      if (!controller.signal.aborted) {
        notice.textContent = error instanceof Error ? error.message : String(error)
      }
    }
    if (resource.kind === 'folder') {
      const rootFolder = resource
      if (instance.scope === 'folder' && ownsResource) {
        const form = document.createElement('form')
        form.className = 'resource-actions'
        const label = document.createElement('label')
        label.textContent = 'Workspace type'
        const select = document.createElement('select')
        select.setAttribute('aria-label', 'Workspace type')
        for (const option of service.folderTypes()) {
          select.append(new Option(option.label, option.id, false, option.id === instance.type))
        }
        label.append(select)
        const submit = menuButton('Open as')
        submit.type = 'submit'
        form.append(label, submit)
        form.addEventListener('submit', (event) => {
          event.preventDefault()
          if (select.value !== instance.type) void service.ascribe(select.value).catch(report)
        })
        panel.append(form)
      }

      const activeFile = instance.scope !== 'global' && instance.resource.kind === 'file' ? instance.resource : undefined
      const tree = companion || resource.origin === 'zoo-cloud' || (instance.scope === 'folder' && instance.type === 'zoo-project')
      let expansion = expandedFolders.get(resource.fs)
      if (!expansion) {
        expansion = new Set()
        expandedFolders.set(resource.fs, expansion)
      }
      const expanded = expansion
      async function listFolder(folder: FolderResource, label: string) {
        const entries = await operations().list(folder, [], controller.signal)
        controller.signal.throwIfAborted()
        const list = document.createElement('ul')
        list.className = 'resource-entries'
        list.setAttribute('aria-label', label)
        for (const entry of entries) {
          const item = document.createElement('li')
          const child = operations().child(folder, entry)
          if (child.kind === 'folder' && tree) {
            const path = child.path.join('/')
            const branch = document.createElement('details')
            const summary = document.createElement('summary')
            summary.textContent = entry.name
            branch.append(summary)
            branch.open = expanded.has(path) || !!activeFile?.path.join('/').startsWith(`${path}/`)
            branch.addEventListener('toggle', () => {
              if (!branch.open) {
                expanded.delete(path)
                return
              }
              expanded.add(path)
              if (branch.children.length > 1) return
              void listFolder(child, `${entry.name} contents`).then((children) => {
                if (branch.children.length === 1) branch.append(children)
              }).catch(report)
            })
            item.append(branch)
          } else {
            const button = menuButton(entry.name, () => {
              void service.open(child.kind === 'file' ? { ...child, folder: rootFolder } : child).catch(report)
            })
            button.setAttribute('aria-label', `Open ${entry.kind} ${entry.name}`)
            if (child.kind === 'file' && child.id === activeFile?.id) button.setAttribute('aria-current', 'page')
            const kind = document.createElement('small')
            kind.textContent = entry.kind === 'folder' ? 'Folder' : 'File'
            item.append(button, kind)
          }
          list.append(item)
        }
        return list
      }

      notice.textContent = 'Loading folder…'
      void listFolder(resource, tree ? 'Project files' : 'Folder contents').then((list) => {
        notice.textContent = list.children.length ? '' : 'This folder is empty.'
        panel.append(list)
      }).catch(report)
    } else {
      notice.textContent = 'Loading file…'
      void operations().readText(resource, [], controller.signal).then((contents) => {
        if (controller.signal.aborted) return
        if (contents.includes('\0')) {
          notice.textContent = 'This file has no text preview.'
          return
        }
        notice.textContent = contents ? '' : 'This file is empty.'
        const text = document.createElement('pre')
        text.textContent = contents
        panel.append(text)
      }).catch(report)
    }

    return () => controller.abort()
  }

  return factory({
    create: () => ({
      exports: undefined,
      items: [
        contribute(resourceWorkspaces, service),
        contribute(folderWorkspaces, { id: 'folder', label: 'Folder', matches: '*', layout: folderLayout }),
        contribute(fileWorkspaces, { id: 'file', label: 'File', matches: '*', layout: fileLayout }),
        contribute(fileWorkspaces, { id: 'markdown', label: 'Markdown', matches: '.md', priority: 10, layout: fileLayout }),
        contribute(workspace.areaTypes, {
          id: 'folder-browser', label: 'Folder browser', icon: layoutIcon('folder'), scope: 'folder',
          mount(host, instance) {
            if (instance.binding.scope === 'folder') return mountResource(host, instance.binding.resource, instance)
            host.textContent = 'No folder has been bound to this area.'
          },
        }),
        contribute(workspace.areaTypes, {
          id: 'file-preview', label: 'File preview', icon: layoutIcon('file'), scope: 'file',
          mount(host, instance) {
            if (instance.binding.scope === 'file') return mountResource(host, instance.binding.resource, instance)
            host.textContent = 'No file has been bound to this area.'
          },
        }),
      ],
    }),
  })
}
