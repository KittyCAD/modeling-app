import { checkedPath } from '../file-system/contract.ts'
import type { Entry, EntryKind, FolderResource } from '../file-system/contract.ts'
import { menuButton } from '../layout/menu.ts'

export function createNewEntryControl(
  folder: FolderResource,
  onCreate: (entry: Entry) => void,
  signal: AbortSignal,
) {
  const write = folder.fs.createEntry?.bind(folder.fs)
  if (!write) return
  const group = document.createElement('div')
  group.className = 'resource-create'
  const actions = document.createElement('div')
  actions.className = 'resource-actions'
  const form = document.createElement('form')
  form.className = 'resource-actions'
  form.hidden = true
  const label = document.createElement('label')
  const title = document.createElement('span')
  const name = document.createElement('input')
  name.required = true
  name.maxLength = 240
  name.autocomplete = 'off'
  const submit = menuButton('Create')
  submit.type = 'submit'
  const message = document.createElement('p')
  message.setAttribute('role', 'status')
  let kind: EntryKind = 'file'
  let busy = false
  let opener: HTMLButtonElement | undefined

  function close(focus: boolean) {
    form.hidden = true
    actions.hidden = false
    message.textContent = ''
    if (focus) opener?.focus()
  }

  function begin(next: EntryKind, trigger: HTMLButtonElement) {
    kind = next
    opener = trigger
    title.textContent = next === 'file' ? 'File name' : 'Folder name'
    name.value = ''
    message.textContent = ''
    form.hidden = false
    actions.hidden = true
    name.focus()
  }

  const newFile = menuButton('New file', () => begin('file', newFile))
  const newFolder = menuButton('New folder', () => begin('folder', newFolder))
  const cancel = menuButton('Cancel', () => close(true))
  actions.append(newFile, newFolder)
  label.append(title, name)
  form.append(label, submit, cancel)
  group.append(actions, form, message)

  form.addEventListener('submit', (event) => {
    event.preventDefault()
    if (!busy) void create()
  })
  form.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !busy) close(true)
  })

  const create = async () => {
    const basename = name.value.trim()
    busy = true
    submit.disabled = cancel.disabled = name.disabled = true
    message.textContent = ''
    try {
      checkedPath([basename])
      await write([...folder.path, basename], kind, signal)
      signal.throwIfAborted()
      close(true)
      onCreate({ name: basename, kind })
    } catch (error) {
      if (!signal.aborted) message.textContent = error instanceof Error ? error.message : String(error)
    } finally {
      busy = false
      submit.disabled = cancel.disabled = name.disabled = false
      if (!form.hidden) name.focus()
    }
  }

  return group
}
