import { menuButton } from '../layout/menu.ts'
import type { FileOperations, FileSystemService, FolderResource, Resource } from './contract.ts'

interface PickerOptions {
  readonly panel: HTMLElement
  readonly controlsHost?: HTMLElement
  readonly pickersHost: HTMLElement
  readonly operations: () => FileOperations
  readonly filesystem: () => FileSystemService
  readonly onChoose: (resource: Resource) => void
  readonly report: (error: unknown) => void
  readonly selection: 'file' | 'folder' | 'either'
  readonly folder?: FolderResource
  readonly current?: Resource
  readonly clear?: HTMLButtonElement
}

export function appendBindingPicker({
  panel, controlsHost = panel, pickersHost, operations, filesystem, onChoose, report, selection, folder, current, clear,
}: PickerOptions) {
  const controls = document.createElement('div')
  controls.className = 'scope-menu-group'
  const status = document.createElement('p')
  status.className = 'scope-menu-description'
  status.setAttribute('role', 'status')
  controlsHost.append(controls, status)

  let browser: AbortController | undefined
  panel.addEventListener('beforetoggle', (event) => {
    if (event.newState === 'closed') {
      browser?.abort()
      showActions(false)
    }
  })

  async function browse(root: FolderResource, trail: readonly FolderResource[]) {
    browser?.abort()
    const visit = new AbortController()
    browser = visit
    const target = trail.at(-1) ?? root
    const back = menuButton('Back', () => {
      if (trail.length) void browse(root, trail.slice(0, -1))
      else showActions(true)
    })
    const title = document.createElement('strong')
    title.textContent = target.name
    controls.replaceChildren(back, title)
    back.focus()
    if (selection !== 'file' && target.id !== current?.id) {
      controls.append(menuButton('Bind to this folder', () => onChoose(target)))
    }
    status.textContent = 'Loading…'
    try {
      const fs = operations()
      const entries = (await fs.list(target, [], visit.signal)).filter((entry) =>
        selection !== 'folder' || entry.kind === 'folder')
      visit.signal.throwIfAborted()
      for (const entry of entries) {
        const child = fs.child(target, entry)
        const button = menuButton(entry.name, () => {
          if (child.kind === 'folder') void browse(root, [...trail, child])
          else onChoose({ ...child, folder: root })
        })
        button.setAttribute('aria-label', child.kind === 'folder' ? `Browse ${child.name}` : `Bind to ${child.name}`)
        button.disabled = child.kind === 'file' && child.id === current?.id
        controls.append(button)
      }
      status.textContent = entries.length ? '' : 'No matching items in this folder.'
    } catch (error) {
      if (!visit.signal.aborted) status.textContent = error instanceof Error ? error.message : String(error)
    }
  }

  function pick(kind: 'file' | 'folder') {
    const input = document.createElement('input')
    input.type = 'file'
    input.hidden = true
    input.setAttribute('aria-label', `Select a local ${kind} for this binding`)
    if (kind === 'folder') input.setAttribute('webkitdirectory', '')
    input.addEventListener('cancel', () => input.remove(), { once: true })
    input.addEventListener('change', () => {
      try {
        const files = input.files
        if (!files?.length) return
        const fs = filesystem()
        const resource = kind === 'file' ? fs.file(files[0]) : fs.folder(Array.from(files))
        if (resource) onChoose(resource)
      } catch (error) {
        report(error)
      } finally {
        input.remove()
      }
    }, { once: true })
    pickersHost.append(input)
    input.click()
  }

  function showActions(focus: boolean) {
    browser?.abort()
    status.textContent = ''
    const buttons: HTMLButtonElement[] = []
    if (folder) {
      const label = selection === 'file' ? 'Browse files…'
        : selection === 'folder' ? 'Browse folders…' : 'Browse files and folders…'
      buttons.push(menuButton(label, () => { void browse(folder, []) }))
    }
    if (selection !== 'folder') buttons.push(menuButton('Choose local file…', () => pick('file')))
    if (selection !== 'file') buttons.push(menuButton('Choose local folder…', () => pick('folder')))
    if (clear) buttons.push(clear)
    controls.replaceChildren(...buttons)
    if (focus) buttons[0]?.focus()
  }

  showActions(false)
}
