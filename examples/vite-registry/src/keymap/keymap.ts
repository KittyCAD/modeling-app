import { facet } from '../core/architecture.ts'

export interface Keybinding {
  readonly command: string
  readonly chord: string
  readonly allowInEditable?: boolean
}

export const keybindings = facet((items: readonly Keybinding[]) => items)

type KeyEvent = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>

export function matchesChord(chord: string, event: KeyEvent, mac: boolean) {
  const parts = chord.toLowerCase().split('+')
  const key = parts.pop()
  if (!key) return false
  // Option can turn a letter into a symbol on Mac.
  const optionLetter = mac && event.altKey && /^[a-z]$/.test(key) && event.code === `Key${key.toUpperCase()}`
  if (event.key.toLowerCase() !== key && !optionLetter) return false
  const modifiers = new Set(parts.map((part) => part === 'mod' ? mac ? 'meta' : 'ctrl' : part))
  return modifiers.size === Number(event.ctrlKey) + Number(event.metaKey)
      + Number(event.shiftKey) + Number(event.altKey)
    && event.ctrlKey === modifiers.has('ctrl')
    && event.metaKey === modifiers.has('meta')
    && event.shiftKey === modifiers.has('shift')
    && event.altKey === modifiers.has('alt')
}

export function formatChord(chord: string, mac: boolean) {
  return chord.split('+').map((part) => {
    if (part === 'mod') return mac ? '⌘' : 'Ctrl'
    if (part === 'alt') return mac ? '⌥' : 'Alt'
    if (part === 'shift') return mac ? '⇧' : 'Shift'
    return part.toUpperCase()
  }).join(mac ? '' : '+')
}

function isEditable(target: EventTarget | null) {
  return target instanceof HTMLElement && (
    target.isContentEditable || !!target.closest('input, textarea, select, [role="textbox"]')
  )
}

export function mountKeymap(
  readBindings: () => readonly Keybinding[],
  canRun: (id: string) => boolean,
  run: (id: string) => void,
  mac: boolean,
) {
  function onKeyDown(event: KeyboardEvent) {
    if (event.defaultPrevented || event.repeat || event.isComposing) return
    const matches = readBindings().filter(({ chord, command, allowInEditable }) =>
      (allowInEditable || !isEditable(event.target)) && matchesChord(chord, event, mac) && canRun(command),
    )
    const ids = new Set(matches.map(({ command }) => command))
    if (ids.size !== 1) return
    event.preventDefault()
    run(matches[0].command)
  }
  window.addEventListener('keydown', onKeyDown)
  return () => window.removeEventListener('keydown', onKeyDown)
}
