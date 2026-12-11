import { effect } from '@preact/signals-core'
import { buttonVariants } from '../ui/button.ts'
import type { LayoutCatalog } from './catalog.ts'
import { createPopover, menuButton } from './menu.ts'

export function createWorkspacePicker(catalog: LayoutCatalog) {
  const root = document.createElement('div')
  root.className = 'workspace-picker'
  const trigger = document.createElement('button')
  trigger.type = 'button'
  trigger.className = buttonVariants({ variant: 'outline' })
  const { panel, open, close } = createPopover()
  panel.setAttribute('aria-label', 'Global workspaces')
  trigger.addEventListener('click', () => open(trigger))
  panel.addEventListener('toggle', () => {
    trigger.setAttribute('aria-expanded', String(panel.matches(':popover-open')))
  })
  root.append(trigger, panel)

  function nameForm(title: string, submit: (name: string) => void, initial = '') {
    const form = document.createElement('form')
    const label = document.createElement('label')
    label.textContent = 'Workspace name'
    const input = document.createElement('input')
    input.required = true
    input.maxLength = 60
    input.value = initial
    label.append(input)
    const save = menuButton(title)
    save.type = 'submit'
    const error = document.createElement('p')
    error.setAttribute('role', 'status')
    error.hidden = true
    form.append(label, save, menuButton('Cancel', close), error)
    form.addEventListener('submit', (event) => {
      event.preventDefault()
      try {
        submit(input.value)
        close()
        trigger.focus()
      } catch (cause) {
        error.textContent = cause instanceof Error ? cause.message : String(cause)
        error.hidden = false
      }
    })
    panel.replaceChildren(form)
    input.focus()
  }

  const stop = effect(() => {
    const active = catalog.current.value
    trigger.textContent = `${active.name} ▾`
    trigger.setAttribute('aria-label', `Workspaces: ${active.name}`)
    trigger.setAttribute('aria-expanded', String(panel.matches(':popover-open')))

    const title = document.createElement('small')
    title.textContent = 'Global workspaces'
    const workspaces = catalog.state.value.workspaces
    const choices = workspaces.map(({ id, name }) => {
      const button = menuButton(name, () => {
        change(() => catalog.select(id))
      })
      button.setAttribute('aria-pressed', String(id === active.id))
      return button
    })
    const error = document.createElement('p')
    error.setAttribute('role', 'status')
    error.hidden = true

    function change(action: () => void) {
      try {
        action()
        close()
        trigger.focus()
      } catch (cause) {
        error.textContent = cause instanceof Error ? cause.message : String(cause)
        error.hidden = false
      }
    }

    const remove = menuButton('Delete workspace', () => {
      if (window.confirm(`Delete “${active.name}”?`)) change(() => catalog.delete(active.id))
    })
    const editable = catalog.editable.value
    remove.disabled = workspaces.length < 2
    panel.replaceChildren(
      title, ...choices, document.createElement('hr'),
      menuButton('New workspace', () => nameForm('Create workspace', catalog.create)),
      ...(editable ? [
        menuButton('Rename workspace', () => nameForm('Save name', (name) => catalog.rename(active.id, name), active.name)),
        remove,
      ] : []),
      error,
    )
  })

  return { root, dispose: stop }
}
