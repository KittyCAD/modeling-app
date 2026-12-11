import { contribute, contributeFrom, factory } from '../core/architecture.ts'
import type { FileOperations } from '../file-system/contract.ts'
import type { LayoutNode, ResourceWorkspace } from '../layout/model.ts'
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

  function mountResource(host: HTMLElement, instance: ResourceWorkspace) {
    const controller = new AbortController()
    const panel = document.createElement('section')
    panel.className = 'resource-panel'
    const name = document.createElement('h2')
    name.textContent = instance.name
    const type = document.createElement('p')
    type.textContent = instance.typeLabel
    const notice = document.createElement('p')
    notice.setAttribute('role', 'status')
    panel.append(name, type, notice)
    host.append(panel)

    function report(error: unknown) {
      if (!controller.signal.aborted) {
        notice.textContent = error instanceof Error ? error.message : String(error)
      }
    }
    const resource = instance.resource
    if (resource.kind === 'folder') {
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
      notice.textContent = 'Loading folder…'
      void operations().list(resource, [], controller.signal).then((entries) => {
        if (controller.signal.aborted) return
        notice.textContent = entries.length ? '' : 'This folder is empty.'
        const list = document.createElement('ul')
        list.className = 'resource-entries'
        list.setAttribute('aria-label', 'Folder contents')
        for (const entry of entries) {
          const item = document.createElement('li')
          const button = menuButton(entry.name, () => {
            void service.open(operations().child(resource, entry)).catch(report)
          })
          button.setAttribute('aria-label', `Open ${entry.kind} ${entry.name}`)
          const kind = document.createElement('small')
          kind.textContent = entry.kind === 'folder' ? 'Folder' : 'File'
          item.append(button, kind)
          list.append(item)
        }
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
          id: 'folder-browser', label: 'Folder browser', scope: 'folder',
          mount(host, instance) {
            if (instance.scope !== 'global' && instance.resource.kind === 'folder') return mountResource(host, instance)
            host.textContent = 'No folder has been bound to this area.'
          },
        }),
        contribute(workspace.areaTypes, {
          id: 'file-preview', label: 'File preview', scope: 'file',
          mount(host, instance) {
            if (instance.scope !== 'global' && instance.resource.kind === 'file') return mountResource(host, instance)
            host.textContent = 'No file has been bound to this area.'
          },
        }),
        contributeFrom(workspace.header, () => ({
          id: 'leave-resource', label: 'Back', action: service.back,
          hidden: !navigation.current.value, order: 105,
        })),
      ],
    }),
  })
}
