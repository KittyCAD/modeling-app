import { type ReadonlySignal, signal } from '@preact/signals-core'
import { isRecord } from '@src/lib/utils'

export type KeeperAppearance = {
  hairStyle?: 'braids' | 'bob' | 'ponytail'
  hairColor?: string
}
export type KeeperAppearancePatch = {
  [K in keyof KeeperAppearance]?: KeeperAppearance[K] | null
}
export type KeeperProfile = {
  appearance: ReadonlySignal<KeeperAppearance>
  temporary?: boolean
  update: (patch: KeeperAppearancePatch) => Promise<void>
}

export function temporaryProfile(): KeeperProfile {
  const appearance = signal<KeeperAppearance>({})
  return {
    appearance,
    temporary: true,
    async update(input) {
      const patch = parseAppearancePatch(input)
      if (!patch)
        return Promise.reject(new Error('Unknown hair color or style.'))
      appearance.value = applyAppearancePatch(appearance.peek(), patch)
    },
  }
}

function validFields(input: unknown): input is KeeperAppearancePatch {
  if (!isRecord(input)) return false
  return Object.entries(input).every(([key, value]) => {
    switch (key) {
      case 'hairStyle':
        return (
          value === null ||
          value === 'braids' ||
          value === 'bob' ||
          value === 'ponytail'
        )
      case 'hairColor':
        return (
          value === null ||
          (typeof value === 'string' && /^#[\da-f]{6}$/i.test(value))
        )
      default:
        return false
    }
  })
}

export function parseAppearance(input: unknown): KeeperAppearance | undefined {
  if (
    validFields(input) &&
    input.hairStyle !== null &&
    input.hairColor !== null
  )
    return applyAppearancePatch({}, input)
}

export function parseAppearancePatch(
  input: unknown
): KeeperAppearancePatch | undefined {
  if (validFields(input) && Object.keys(input).length) return input
}

export function applyAppearancePatch(
  current: KeeperAppearance,
  patch: KeeperAppearancePatch
): KeeperAppearance {
  const { hairStyle, hairColor } = { ...current, ...patch }
  return {
    ...(hairStyle && { hairStyle }),
    ...(hairColor && { hairColor }),
  }
}
