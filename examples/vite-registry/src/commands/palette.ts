import { computed, effect } from '@preact/signals-core'
import type { ReadonlySignal } from '@preact/signals-core'
import { formatChord } from '../keymap/keymap.ts'
import type { Keybinding } from '../keymap/keymap.ts'
import { createDialog } from '../ui/dialog.ts'
import { findCommands } from './contract.ts'
import type { Command } from './contract.ts'
import { createPaletteMachine } from './palette-machine.ts'

export function mountPalette(
  host: HTMLElement,
  commands: ReadonlySignal<ReadonlyMap<string, Command>>,
  bindings: ReadonlySignal<readonly Keybinding[]>,
  run: (id: string) => void,
  mac: boolean,
) {
  const machine = createPaletteMachine()
  const input = document.createElement('input')
  input.type = 'search'
  input.placeholder = 'Search commands'
  input.autofocus = true
  input.setAttribute('aria-label', 'Search commands')
  input.setAttribute('role', 'combobox')
  input.setAttribute('aria-expanded', 'true')
  input.setAttribute('aria-controls', 'workspace-command-results')
  input.setAttribute('aria-autocomplete', 'list')

  const list = document.createElement('ul')
  list.id = 'workspace-command-results'
  list.setAttribute('role', 'listbox')
  list.setAttribute('aria-label', 'Commands')
  const empty = document.createElement('p')
  empty.textContent = 'No matching commands'

  const dialog = createDialog('Commands', close)
  dialog.classList.add('command-palette')
  dialog.append(input, list, empty)
  host.append(dialog)

  const results = computed(() => {
    const state = machine.state.value
    return state.view === 'search' ? findCommands(commands.value, state.query) : []
  })

  const stop = effect(() => {
    const state = machine.state.value
    if (state.view === 'closed') {
      if (dialog.open) dialog.close()
      return
    }
    const items = results.value
    const selected = Math.min(state.selected, items.length - 1)
    list.replaceChildren(...items.map((command, index) => {
      const row = document.createElement('li')
      row.id = `workspace-command-${index}`
      row.setAttribute('role', 'option')
      row.setAttribute('aria-selected', String(index === selected))
      const label = document.createElement('span')
      label.textContent = command.title
      row.append(label)
      const shortcut = bindings.value.find(({ command: id }) => id === command.id)
      if (shortcut) {
        const key = document.createElement('kbd')
        key.textContent = formatChord(shortcut.chord, mac)
        row.append(key)
      }
      row.addEventListener('pointerdown', (event) => event.preventDefault())
      row.addEventListener('click', () => execute(command.id))
      return row
    }))
    empty.hidden = items.length > 0
    if (input.value !== state.query) input.value = state.query
    if (!dialog.open) dialog.showModal()
    const active = list.children.item(selected)
    if (active) {
      input.setAttribute('aria-activedescendant', active.id)
      active.scrollIntoView({ block: 'nearest' })
    } else {
      input.removeAttribute('aria-activedescendant')
    }
  })

  input.addEventListener('input', () => {
    machine.send({ type: 'query', value: input.value })
  })
  input.addEventListener('keydown', (event) => {
    const state = machine.state.peek()
    if (state.view !== 'search' || event.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      close()
      return
    }
    const items = results.peek()
    const selected = Math.max(0, Math.min(state.selected, items.length - 1))
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      machine.send({ type: 'move', selected, count: items.length, by: event.key === 'ArrowDown' ? 1 : -1 })
    }
    if (event.key === 'Enter' && items[selected]) {
      event.preventDefault()
      execute(items[selected].id)
    }
  })

  function execute(id: string) {
    const command = machine.send({ type: 'execute', id })
    if (command) run(command)
  }

  function close() { machine.send({ type: 'close' }) }

  return {
    close,
    toggle: () => machine.send({ type: 'toggle' }),
    dispose() {
      stop()
      machine.dispose()
      dialog.remove()
    },
  }
}
