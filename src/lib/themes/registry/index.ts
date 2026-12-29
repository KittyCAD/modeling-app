import { computed, effect } from '@preact/signals-core'
import type { ExtensionSettingDefinition } from '@src/lib/settings/extensionSettings'
import { Setting } from '@src/lib/settings/Setting'
import { ColorPaletteInput } from '@src/lib/themes/ColorPaletteInput'
import { applyPalette } from '@src/lib/themes/palette'
import {
  colorPalettesFacet,
  defaultPalette,
} from '@src/lib/themes/registry/contract'
import { builtInPalettes } from '@src/lib/themes/registry/palettes'
import {
  settingsFacet,
  settingsService,
} from '@src/registry/contracts/settings'
import { observe, observeService } from '@src/registry/inputs'
import { contribute, factory } from 'plankton'

function paletteId(value: unknown) {
  return typeof value === 'string' && value.trim() ? value : undefined
}

const themes = factory({
  dependencies: {
    palettes: observe(colorPalettesFacet),
    settings: observeService(settingsService),
  },
  create({ palettes, settings }) {
    const resolve = (id: string) => palettes.value.get(id) ?? defaultPalette
    const selected = computed(() => {
      const id =
        settings.current.value?.current.value.app.colorPalette?.currentSignal
          .value
      return id ? resolve(id) : defaultPalette
    })
    const colorPalette: ExtensionSettingDefinition = {
      createSetting: () =>
        new Setting<string>({
          title: 'Color palette',
          description: 'Choose interface colors for both light and dark mode.',
          defaultValue: defaultPalette.id,
          hideOnLevel: 'project',
          validate: (id) => paletteId(id) !== undefined,
          Component: ColorPaletteInput,
          commandConfig: {
            inputType: 'options',
            defaultValueFromContext: (context) =>
              resolve(context.app.colorPalette.current).id,
            options: (_, context) => {
              const current = resolve(context.app.colorPalette.current)
              return Array.from(palettes.value.values(), (palette) => ({
                name: palette.label,
                value: palette.id,
                isCurrent: palette.id === current.id,
              }))
            },
          },
        }),
      userToml: {
        sectionKey: 'app',
        tomlKey: 'color_palette',
        fromToml: paletteId,
        toToml: paletteId,
      },
    }
    return {
      items: [contribute(settingsFacet, () => ({ app: { colorPalette } }))],
      start() {
        if (typeof document === 'undefined') return
        return effect(() =>
          applyPalette(document.documentElement.style, selected.value)
        )
      },
    }
  },
})

export default [
  ...builtInPalettes.map((palette) =>
    contribute(colorPalettesFacet, () => palette)
  ),
  themes,
]
