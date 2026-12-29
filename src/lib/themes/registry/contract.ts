import { Facet } from 'plankton'

type Tone = 10 | 20 | 30 | 40 | 50 | 60 | 70 | 80 | 90 | 100 | 110

/** OKLCH channels from light to dark. Both modes use the same ramp. */
export interface ColorPalette {
  readonly id: string
  readonly label: string
  readonly tones: Readonly<Record<Tone, `${number}% ${number} ${number}`>>
}

export const defaultPalette = {
  id: 'default',
  label: 'Default',
  tones: undefined,
} as const

export type PaletteChoice = ColorPalette | typeof defaultPalette

export const colorPalettesFacet = new Facet<
  ColorPalette,
  ReadonlyMap<string, PaletteChoice>
>('themes.colorPalettes', (inputs) => {
  const palettes = new Map<string, PaletteChoice>([
    [defaultPalette.id, defaultPalette],
  ])
  for (const palette of inputs) {
    // Plankton supplies higher-precedence contributions first.
    if (palette.id.trim() && !palettes.has(palette.id)) {
      palettes.set(palette.id, palette)
    }
  }
  return palettes
})
