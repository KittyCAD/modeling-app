import { Themes } from '@src/lib/theme'
import type {
  PaletteColors,
  resolvePalette,
} from '@src/lib/themes/registry/contract'

// Existing Tailwind utilities interpolate these values inside oklch(... / opacity).
function paletteVariables(colors: PaletteColors, dark: boolean) {
  const { text, muted, panel, highlight, border, editor } = colors
  const mix = (a: string, b: string) => `color-mix(in oklab, ${a}, ${b})`
  const tones = dark
    ? [
        text,
        mix(text, muted),
        muted,
        muted,
        muted,
        mix(muted, border),
        mix(border, highlight),
        border,
        highlight,
        panel,
        editor,
      ]
    : [
        panel,
        highlight,
        border,
        mix(border, muted),
        mix(border, muted),
        muted,
        muted,
        mix(muted, text),
        text,
        text,
        text,
      ]
  return [
    ...Object.entries(colors).map(([role, color]) => [
      `--theme-${role}`,
      color,
    ]),
    ...tones.map((tone, index) => [
      `--_chalkboard-${(index + 1) * 10}`,
      `from ${tone} l c h`,
    ]),
    ['--_primary', `from ${colors.action} l c h`],
    ['--_accent', `from ${colors.accent} l c h`],
    ['--primary', colors.action],
  ]
}

export function applyPalette(
  root: HTMLElement,
  palette: ReturnType<typeof resolvePalette>
) {
  if (!palette.colors) return
  const { style } = root
  const previousId = root.dataset.colorPalette
  root.dataset.colorPalette = palette.id
  const previous = paletteVariables(
    palette.colors,
    palette.mode === Themes.Dark
  ).map(([key, value]) => {
    const original = style.getPropertyValue(key)
    const priority = style.getPropertyPriority(key)
    style.setProperty(key, value)
    return { key, original, priority }
  })
  return () => {
    if (previousId === undefined) delete root.dataset.colorPalette
    else root.dataset.colorPalette = previousId
    for (const { key, original, priority } of previous) {
      if (original) style.setProperty(key, original, priority)
      else style.removeProperty(key)
    }
  }
}
