import type { MouseGuard } from '@src/lib/cameraControls'
import {
  MODE_MODELING_KEYMAP_SCOPE,
  MODE_SKETCH_SOLVE_KEYMAP_SCOPE,
  type KeymapBinding,
  type KeymapDocument,
  type KeymapItem,
  USER_KEYMAP_SOURCE,
  getBoundKeymapCommand,
  normalizeKeymapChord,
} from '@src/registry/contracts/keymap'

const actions = [
  { action: 'pan', command: 'zds.camera.panDrag', title: 'Pan' },
  { action: 'rotate', command: 'zds.camera.orbitDrag', title: 'Orbit' },
  { action: 'zoom', command: 'zds.camera.zoomDrag', title: 'Drag to zoom' },
] as const

type CameraDragAction = (typeof actions)[number]['action']

export function isCameraDragCommand(command: string) {
  return actions.some((action) => action.command === command)
}

export function resetCameraDragBindings(
  bindings: readonly KeymapBinding[],
  command?: string
) {
  return bindings.filter((binding) => {
    const boundCommand = getBoundKeymapCommand(binding.command)
    return (
      !isCameraDragCommand(boundCommand) ||
      (command !== undefined && command !== boundCommand)
    )
  })
}

export function cameraDragKeymap(preset: MouseGuard): KeymapDocument {
  return {
    source: 'Camera preset',
    bindings: actions.map(({ action, command, title }) => ({
      id: command,
      command,
      title,
      // A camera action lists alternative drag gestures, each matched independently.
      keystrokes: preset[action].gestures,
      when: [MODE_MODELING_KEYMAP_SCOPE, MODE_SKETCH_SOLVE_KEYMAP_SCOPE],
      userBindingCommand: command,
    })),
  }
}

export function mouseDragChord(event: MouseEvent) {
  const button = { 1: 'left', 2: 'right', 3: 'left-right', 4: 'middle' }[
    event.buttons as 1 | 2 | 3 | 4
  ]
  if (!button) return undefined
  return [
    event.ctrlKey && 'ctrl',
    event.metaKey && 'meta',
    event.altKey && 'alt',
    event.shiftKey && 'shift',
    `${button}-drag`,
  ]
    .filter(Boolean)
    .join('+')
}

export function isMouseDragChord(chord: string) {
  return /(?:^|\+)(?:left|middle|right|left-right)-drag$/.test(
    normalizeKeymapChord(chord)
  )
}

export function resolveCameraDrag(
  items: readonly KeymapItem[],
  preset: MouseGuard,
  event: MouseEvent,
  enabled: Readonly<Record<CameraDragAction, boolean>>
): CameraDragAction | 'none' {
  const chord = mouseDragChord(event)
  if (!chord) return 'none'

  const bindings = actions.map(({ action, command }) => ({
    action,
    item: items.find((item) => item.command === command),
  }))
  const override = bindings.find(
    ({ item }) =>
      item?.source === USER_KEYMAP_SOURCE &&
      item.keystrokes.some((gesture) => normalizeKeymapChord(gesture) === chord)
  )
  if (override) return enabled[override.action] ? override.action : 'none'

  const inherited = bindings.find(({ action, item }) => {
    if (!enabled[action] || !item || item.source === USER_KEYMAP_SOURCE)
      return false
    return action === 'zoom'
      ? preset.zoom.dragCallback(event)
      : preset[action].callback(event)
  })
  return inherited?.action ?? 'none'
}
