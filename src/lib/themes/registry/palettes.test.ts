import { builtInPalettes } from '@src/lib/themes/registry/palettes'
import { hexToRgba } from '@src/lib/utils'
import { expect, it } from 'vitest'

function luminance(hex: string) {
  const rgb = hexToRgba(hex)
  if (!rgb) throw new Error(`Invalid palette color ${hex}`)
  const linear = (channel: number) =>
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  return (
    0.2126 * linear(rgb.r) + 0.7152 * linear(rgb.g) + 0.0722 * linear(rgb.b)
  )
}

it.each(builtInPalettes)(
  'keeps text and syntax legible in $label',
  (palette) => {
    const variants = palette.mode
      ? [palette.colors]
      : [palette.light, palette.dark]
    for (const colors of variants) {
      const check = (background: string, ...foregrounds: string[]) => {
        const bg = luminance(background) + 0.05
        for (const color of foregrounds) {
          const fg = luminance(color) + 0.05
          expect(
            Math.max(bg / fg, fg / bg),
            `${color} on ${background}`
          ).toBeGreaterThanOrEqual(4.5)
        }
      }
      check(colors.panel, colors.text, colors.muted, colors.accent)
      check(colors.highlight, colors.text, colors.muted)
      check(colors.selection, colors.text)
      check(colors.canvas, colors.text, colors.muted)
      check(colors.frame, colors.text)
      check(colors.action, '#ffffff')
      check(
        colors.editor,
        colors.text,
        colors.muted,
        colors.accent,
        colors.keyword,
        colors.variable,
        colors.function,
        colors.string,
        colors.number,
        colors.comment
      )
    }
  }
)
