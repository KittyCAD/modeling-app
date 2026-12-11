import type { FileOperations, FileSystemService, FolderResource, Resource } from '../file-system/contract.ts'
import { bindArea } from '../layout/contract.ts'
import { menuButton } from '../layout/menu.ts'
import type { GlobalWorkspace, WorkspaceInstance } from '../layout/model.ts'
import { createBindingMenu } from '../layout/scope-menu.ts'
import type { createResourceNavigation } from './navigation.ts'

export function createWorkspaceBindingMenu(
  instance: WorkspaceInstance,
  global: GlobalWorkspace,
  pickersHost: HTMLElement,
  operations: () => FileOperations,
  filesystem: () => FileSystemService,
  report: (error: unknown) => void,
  navigation?: ReturnType<typeof createResourceNavigation>,
) {
  const binding = bindArea(instance, global, instance.scope)
  const menu = createBindingMenu('Workspace scope', binding)
  if (!navigation) return menu
  const tabs = navigation

  const controls = document.createElement('div')
  controls.className = 'scope-menu-group'
  const status = document.createElement('p')
  status.className = 'scope-menu-description'
  status.setAttribute('role', 'status')
  menu.panel.append(controls, status)

  const lifetime = new AbortController()
  menu.panel.addEventListener('beforetoggle', (event) => {
    if (event.newState === 'closed') lifetime.abort()
  })

  function run(operation: () => Promise<void>) {
    menu.finish()
    void operation().catch(report)
  }
  function bind(resource: Resource) {
    run(() => tabs.rebind(instance.id, resource))
  }

  const current = instance.scope === 'global' ? undefined : instance.resource
  const folder = current?.kind === 'file' ? current.folder : current
  let browser: AbortController | undefined

  async function browse(root: FolderResource, trail: readonly FolderResource[]) {
    browser?.abort()
    const visit = new AbortController()
    browser = visit
    const signal = AbortSignal.any([visit.signal, lifetime.signal])
    const target = trail.at(-1) ?? root
    const back = menuButton('Back', () => {
      if (trail.length) void browse(root, trail.slice(0, -1))
      else showActions()
    })
    const title = document.createElement('strong')
    title.textContent = target.name
    controls.replaceChildren(back, title)
    back.focus()
    if (target.id !== current?.id) controls.append(menuButton('Bind to this folder', () => bind(target)))
    status.textContent = 'Loading…'
    try {
      const fs = operations()
      const entries = await fs.list(target, [], signal)
      signal.throwIfAborted()
      for (const entry of entries) {
        const child = fs.child(target, entry)
        const button = menuButton(entry.name, () => {
          if (child.kind === 'folder') void browse(root, [...trail, child])
          else bind({ ...child, folder: root })
        })
        button.setAttribute('aria-label', child.kind === 'folder' ? `Browse ${child.name}` : `Bind to ${child.name}`)
        button.disabled = child.kind === 'file' && child.id === current?.id
        controls.append(button)
      }
      status.textContent = entries.length ? '' : 'This folder is empty.'
    } catch (error) {
      if (!signal.aborted) status.textContent = error instanceof Error ? error.message : String(error)
    }
  }

  function pick(kind: 'file' | 'folder') {
    const input = document.createElement('input')
    input.type = 'file'
    input.hidden = true
    input.setAttribute('aria-label', `Select a local ${kind} for this workspace`)
    if (kind === 'folder') input.setAttribute('webkitdirectory', '')
    input.addEventListener('cancel', () => input.remove(), { once: true })
    input.addEventListener('change', () => {
      try {
        const files = input.files
        if (!files?.length) return
        const fs = filesystem()
        const resource = kind === 'file' ? fs.file(files[0]) : fs.folder(Array.from(files))
        if (resource) bind(resource)
      } catch (error) {
        report(error)
      } finally {
        input.remove()
      }
    }, { once: true })
    pickersHost.append(input)
    input.click()
  }

  function showActions(focus = true) {
    browser?.abort()
    status.textContent = ''
    const buttons = [
      menuButton('Choose local file…', () => pick('file')),
      menuButton('Choose local folder…', () => pick('folder')),
    ]
    if (folder) buttons.unshift(menuButton('Browse files and folders…', () => { void browse(folder, []) }))
    if (current) {
      const clear = menuButton('Clear binding', () => run(() => tabs.clearBinding(instance.id)))
      const parent = current.kind === 'file' ? current.folder : undefined
      clear.title = parent ? `Return to ${parent.name}` : 'Return to Global scope'
      clear.setAttribute('aria-label', 'Clear binding')
      const destination = document.createElement('small')
      destination.textContent = parent?.name ?? 'Global'
      destination.setAttribute('aria-hidden', 'true')
      clear.append(destination)
      buttons.push(clear)
    }
    controls.replaceChildren(...buttons)
    if (focus) buttons[0].focus()
  }

  showActions(false)
  return menu
}
