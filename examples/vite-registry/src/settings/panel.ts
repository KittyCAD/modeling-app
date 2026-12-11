import { effect } from '@preact/signals-core'
import type { ReadonlySignal } from '@preact/signals-core'
import { createDialog } from '../ui/dialog.ts'
import type { ToggleSetting } from './contract.ts'
import type { createSettings } from './settings.ts'

export function mountSettings(
  host: HTMLElement,
  definitions: ReadonlySignal<readonly ToggleSetting[]>,
  settings: ReturnType<typeof createSettings>,
) {
  const dialog = createDialog('Settings', close)
  const content = document.createElement('div')
  content.className = 'settings-fields'
  const notice = document.createElement('p')
  notice.className = 'ui-notice'
  notice.setAttribute('role', 'status')
  notice.hidden = true
  dialog.append(content, notice)
  host.append(dialog)

  const stop = effect(() => {
    const focused = content.querySelector<HTMLInputElement>('input:focus')?.name
    const groups = new Map<string, HTMLFieldSetElement>()
    for (const definition of definitions.value) {
      let group = groups.get(definition.group)
      if (!group) {
        group = document.createElement('fieldset')
        const legend = document.createElement('legend')
        legend.textContent = definition.group
        group.append(legend)
        groups.set(definition.group, group)
      }

      const row = document.createElement('label')
      const text = document.createElement('span')
      text.textContent = definition.label
      if (definition.description) {
        const description = document.createElement('small')
        description.textContent = definition.description
        text.append(description)
      }

      const input = document.createElement('input')
      input.type = 'checkbox'
      input.name = definition.id
      input.checked = settings.read(definition)
      input.addEventListener('change', () => {
        notice.hidden = true
        try {
          settings.set(definition, input.checked)
        } catch (error) {
          input.checked = settings.read(definition)
          notice.textContent = error instanceof Error ? error.message : String(error)
          notice.hidden = false
        }
      })
      row.append(text, input)
      group.append(row)
    }
    if (groups.size) content.replaceChildren(...groups.values())
    else content.textContent = 'No settings contributed'
    Array.from(content.querySelectorAll('input')).find((input) => input.name === focused)?.focus()
  })

  function close() {
    if (dialog.open) dialog.close()
  }

  return {
    close,
    open() {
      if (dialog.open) return
      notice.hidden = true
      dialog.showModal()
    },
    dispose() {
      stop()
      dialog.remove()
    },
  }
}
