import { computed, signal } from '@preact/signals-core'
import {
  darkModeMatcher,
  getSystemTheme,
  type ResolvedTheme,
  Themes,
} from '@src/lib/theme'
import { settingsService } from '@src/registry/contracts/settings'
import { observe, observeService } from '@src/registry/inputs'
import { Facet, factory } from 'plankton'

type Hex = `#${string}`

export interface PaletteColors {
  readonly frame: Hex
  readonly panel: Hex
  readonly canvas: Hex
  readonly editor: Hex
  readonly highlight: Hex
  readonly selection: Hex
  readonly border: Hex
  readonly text: Hex
  readonly muted: Hex
  readonly action: Hex
  readonly accent: Hex
  readonly keyword: Hex
  readonly variable: Hex
  readonly function: Hex
  readonly number: Hex
  readonly string: Hex
  readonly comment: Hex
}

export type ColorPalette = {
  readonly id: string
  readonly label: string
} & (
  | { readonly mode: ResolvedTheme; readonly colors: PaletteColors }
  | {
      readonly mode?: undefined
      readonly light: PaletteColors
      readonly dark: PaletteColors
    }
)

export const defaultPalette = {
  id: 'default',
  label: 'Default',
  mode: undefined,
  light: undefined,
  dark: undefined,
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

export function resolvePalette(palette: PaletteChoice, mode: ResolvedTheme) {
  return {
    id: palette.id,
    mode: palette.mode ?? mode,
    colors: palette.mode ? palette.colors : palette[mode],
  }
}

/** Share one resolved color set between the document and all open scenes. */
export const activePalette = factory({
  dependencies: {
    palettes: observe(colorPalettesFacet),
    settings: observeService(settingsService),
  },
  create({ palettes, settings }) {
    const system = signal(getSystemTheme())
    const onChange = () => {
      system.value = getSystemTheme()
    }
    return {
      exports: computed(() => {
        const app = settings.current.value?.current.value.app
        const id = app?.colorPalette?.currentSignal.value
        const palette = (id && palettes.value.get(id)) || defaultPalette
        const mode = app?.theme.currentSignal.value ?? Themes.System
        return resolvePalette(
          palette,
          mode === Themes.System ? system.value : mode
        )
      }),
      start() {
        darkModeMatcher?.addEventListener('change', onChange)
        return () => darkModeMatcher?.removeEventListener('change', onChange)
      },
    }
  },
})
