import {
  clickEventToKeymapChord,
  type KeymapDocumentBinding,
  type KeymapService,
  MODE_MODELING_KEYMAP_SCOPE,
  MODE_SKETCH_SOLVE_KEYMAP_SCOPE,
} from '@src/registry/contracts/keymap'

const selectionClickActions = [
  {
    command: 'zds.selection.replace',
    title: 'Replace selection in 3D',
    scope: MODE_MODELING_KEYMAP_SCOPE,
    chord: 'click',
    additive: false,
  },
  {
    command: 'zds.selection.toggle',
    title: 'Toggle selection in 3D',
    scope: MODE_MODELING_KEYMAP_SCOPE,
    chord: 'shift+click',
    additive: true,
  },
  {
    command: 'zds.sketchSelection.replace',
    title: 'Replace selection in a sketch',
    scope: MODE_SKETCH_SOLVE_KEYMAP_SCOPE,
    chord: undefined,
    additive: false,
  },
  {
    command: 'zds.sketchSelection.toggle',
    title: 'Toggle selection in a sketch',
    scope: MODE_SKETCH_SOLVE_KEYMAP_SCOPE,
    chord: 'click',
    additive: true,
  },
]

export const selectionClickBindings: readonly KeymapDocumentBinding[] =
  selectionClickActions.map(({ command, title, scope, chord }) => ({
    id: command,
    command,
    title,
    when: [scope],
    keystrokes: chord ? [chord] : [],
  }))

export function isSelectionClickCommand(command: string) {
  return selectionClickActions.some((action) => action.command === command)
}

export type SelectionClickIntent = { additive: boolean; clearOnMiss: boolean }

export function resolveSelectionClick(
  keymap: Pick<KeymapService, 'matchClick'> | undefined,
  event: MouseEvent,
  scope:
    | typeof MODE_MODELING_KEYMAP_SCOPE
    | typeof MODE_SKETCH_SOLVE_KEYMAP_SCOPE
): SelectionClickIntent | undefined {
  const chord = clickEventToKeymapChord(event)
  if (!chord || event.defaultPrevented) return undefined

  const actions = selectionClickActions.filter(
    (action) => action.scope === scope
  )
  const binding = keymap?.matchClick(event, [scope], (item) =>
    actions.some((action) => action.command === item.command)
  )
  const action = keymap
    ? actions.find((action) => action.command === binding?.command)
    : actions.find((action) => action.chord === chord)
  if (!action) return undefined

  return {
    additive: action.additive,
    clearOnMiss: !action.additive || chord === 'click',
  }
}
