import type { DragBindingMatch } from '@src/registry/contracts/keymap'

export const cameraDragActions = [
  { action: 'pan', command: 'zds.camera.panDrag', title: 'Pan' },
  { action: 'rotate', command: 'zds.camera.orbitDrag', title: 'Orbit' },
  { action: 'zoom', command: 'zds.camera.zoomDrag', title: 'Drag to zoom' },
] as const

type CameraDragAction = (typeof cameraDragActions)[number]['action']

export function resolveCameraDrag(
  matches: readonly DragBindingMatch[],
  enabled: Readonly<Record<CameraDragAction, boolean>>
): CameraDragAction | 'none' {
  const override = cameraDragActions.find(({ command }) =>
    matches.some((match) => match.command === command && match.isOverride)
  )
  if (override) return enabled[override.action] ? override.action : 'none'

  const inherited = cameraDragActions.find(
    ({ action, command }) =>
      enabled[action] && matches.some((match) => match.command === command)
  )
  return inherited?.action ?? 'none'
}
