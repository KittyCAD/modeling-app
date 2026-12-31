import type { ToyKind } from '@src/lib/playground/toys'
import { isArray, isRecord } from '@src/lib/utils'
import { pads } from '@src/lib/playground/world'

import { paints, toyKinds } from '@src/lib/playground/agentProtocol'
export { paints, toyKinds }
type Paint = keyof typeof paints
export type Plan = { kind: ToyKind; paint: Paint }
const kinds: Record<ToyKind, RegExp> = {
  ramp: /\b(ramps?|jump|cars?|racer|track)\b/,
  pins: /\b(bowling|pins?|lane)\b/,
  target: /\b(targets?|bullseye|archery|dart)\b/,
  hoop: /\b(hoops?|basketball|basket)\b/,
  spring: /\b(spring|springs|trampoline|pad|bounce)\b/,
}
const colors = Object.keys(paints) as Paint[]
export const maxToys = pads.length

export function parseRequest(request: string) {
  const text = request.toLowerCase()
  const powerText = /(\d{1,3})\s*(?:%|percent)/.exec(text)
  const power = powerText
    ? Math.min(125, Math.max(65, Number(powerText[1]))) / 100
    : 1
  const kind = toyKinds.find((k) => kinds[k].test(text))
  const paint = colors.find((k) => text.includes(k)) ?? 'orange'
  if (/\b(undo|remove last|delete last)\b/.test(text))
    return { action: 'undo' } as const
  if (/\b(stay|wait|stop following)\b/.test(text))
    return { action: 'stay' } as const
  if (/\b(follow|come here)\b/.test(text)) return { action: 'follow' } as const
  const test = /\b(test|playtest|try|shoot|throw|launch|bowl|play)\b/.test(text)
  if (kind && (!test || /\b(build|create|make|add|spawn)\b/.test(text)))
    return { action: 'build', plan: { kind, paint }, test, power } as const
  if (test) return { action: 'test', kind, power } as const
  return { action: 'help' } as const
}

export function loadPlans(storageKey: string): Plan[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
    if (!isArray(stored)) return []
    return stored
      .filter(
        (p): p is Plan =>
          isRecord(p) &&
          toyKinds.some((k) => k === p.kind) &&
          colors.some((k) => k === p.paint)
      )
      .slice(0, maxToys)
      .map(({ kind, paint }) => ({ kind, paint }))
  } catch {
    return []
  }
}
