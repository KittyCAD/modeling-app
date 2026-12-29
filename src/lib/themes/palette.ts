import type { PaletteChoice } from '@src/lib/themes/registry/contract'

export function paletteVariables({ tones }: PaletteChoice) {
  return Object.entries(tones ?? {}).map(
    ([level, channels]) => [`--_chalkboard-${level}`, channels] as const
  )
}

export function applyPalette(
  style: CSSStyleDeclaration,
  palette: PaletteChoice
) {
  const previous = paletteVariables(palette).map(([key, value]) => {
    const original = style.getPropertyValue(key)
    const priority = style.getPropertyPriority(key)
    style.setProperty(key, value)
    return { key, original, priority }
  })
  return () => {
    for (const { key, original, priority } of previous) {
      if (original) style.setProperty(key, original, priority)
      else style.removeProperty(key)
    }
  }
}
