import {
  clickEventToKeymapChord,
  type KeymapDocumentBinding,
  MODE_MODELING_KEYMAP_SCOPE,
  MODE_SKETCH_SOLVE_KEYMAP_SCOPE,
  type ReadClickBindings,
} from '@src/registry/contracts/keymap'

const selectionClickActions = [
  {
    command: 'zds.selection.replace',
    title: 'Replace selection',
    chord: 'ctrl+click',
    additive: false,
  },
  {
    command: 'zds.selection.toggle',
    title: 'Toggle selection',
    chord: 'click',
    additive: true,
  },
]

export const selectionClickBindings: readonly KeymapDocumentBinding[] =
  selectionClickActions.map(({ command, title, chord }) => ({
    id: command,
    command,
    title,
    when: [MODE_MODELING_KEYMAP_SCOPE, MODE_SKETCH_SOLVE_KEYMAP_SCOPE],
    keystrokes: [chord],
    pointer: { kind: 'click', buttons: [0] },
  }))

function isSelectionClickCommand(command: string) {
  return selectionClickActions.some((action) => action.command === command)
}

export type SelectionClickIntent = { additive: boolean; clearOnMiss: boolean }

export function resolveSelectionClick(
  readClickBindings: ReadClickBindings | undefined,
  event: MouseEvent,
  scope:
    | typeof MODE_MODELING_KEYMAP_SCOPE
    | typeof MODE_SKETCH_SOLVE_KEYMAP_SCOPE
): SelectionClickIntent | undefined {
  if (event.button !== 0 || event.defaultPrevented) return undefined
  const chord = clickEventToKeymapChord(event)
  if (!chord) return undefined

  const keymap = readClickBindings?.()
  const binding = keymap?.matchClick(event, [scope], (item) =>
    isSelectionClickCommand(item.command)
  )
  const action = keymap
    ? selectionClickActions.find(
        (action) => action.command === binding?.command
      )
    : selectionClickActions.find((action) => action.chord === chord)
  if (!action) return undefined

  return {
    additive: action.additive,
    clearOnMiss: !action.additive || chord === 'click',
  }
}
