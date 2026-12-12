import { layoutIcon } from '../layout/icons.ts'
import { contribute, factory } from '../core/architecture.ts'
import type { FileOperations, FolderResource, Resource } from '../file-system/contract.ts'
import type { AreaContext } from '../layout/contract.ts'
import type { LayoutNode } from '../layout/model.ts'
import { menuButton } from '../layout/menu.ts'
import { workspace } from '../workspace/contract.ts'
import { fileWorkspaces, folderWorkspaces, resourceWorkspaces } from './contract.ts'
import { createNewEntryControl } from './new-entry.ts'
import type { createResourceNavigation } from './navigation.ts'
import './style.css'

const folderLayout: LayoutNode = { kind: 'area', id: 'folder', areaType: 'folder-browser' }
const fileLayout: LayoutNode = { kind: 'area', id: 'file', areaType: 'code-editor' }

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
      const expanded = expandedFolders.get(resource.fs) ?? new Set<string>()
      expandedFolders.set(resource.fs, expanded)
      let tree: HTMLElement | undefined
      const loadTree = async () => {
        notice.textContent = 'Loading folder…'
        const { createFileTree } = await import('./file-tree.ts')
        const result = await createFileTree({
          folder: resource, selected: activeFile, operations: operations(), expanded,
          open: (file) => { void service.open(file).catch(report) },
          report, signal: controller.signal, label: resource.origin === 'zoo-cloud' ? 'Project files' : 'Folder contents',
        })
        if (controller.signal.aborted) return
        notice.textContent = result.count ? '' : 'This folder is empty.'
        tree?.remove()
        tree = result.tree
        panel.append(tree)
      }
      const newEntry = createNewEntryControl(resource, (entry) => {
        if (entry.kind === 'file') void service.open(operations().child(resource, entry)).catch(report)
        else void loadTree().catch(report)
      }, controller.signal)
      if (newEntry) panel.append(newEntry)
      void loadTree().catch(report)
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
          id: 'folder-browser', label: 'File tree', icon: layoutIcon('folder'), scope: 'folder',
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
