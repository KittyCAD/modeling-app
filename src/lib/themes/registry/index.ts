import { computed, effect } from '@preact/signals-core'
import type { ExtensionSettingDefinition } from '@src/lib/settings/extensionSettings'
import { Setting } from '@src/lib/settings/Setting'
import { ColorPaletteInput } from '@src/lib/themes/ColorPaletteInput'
import { applyPalette } from '@src/lib/themes/palette'
import {
  activePalette,
  colorPalettesFacet,
  defaultPalette,
} from '@src/lib/themes/registry/contract'
import { builtInPalettes } from '@src/lib/themes/registry/palettes'
import { settingsFacet } from '@src/registry/contracts/settings'
import { observe } from '@src/registry/inputs'
import { contribute, factory } from 'plankton'

function paletteId(value: unknown) {
  return typeof value === 'string' && value.trim() ? value : undefined
}

const themes = factory({
  dependencies: {
    palettes: observe(colorPalettesFacet),
    active: activePalette,
  },
  create({ palettes, active }) {
    const resolve = (id: string) => palettes.value.get(id) ?? defaultPalette
    const colorPalette: ExtensionSettingDefinition = {
      createSetting() {
        const setting = new Setting<string>({
          title: 'Color palette',
          description:
            'Choose colors for the workspace, 3D background and code editor.',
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
        })
        return Object.assign(setting, {
          mode: computed(() => resolve(setting.currentSignal.value).mode),
        })
      },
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
          applyPalette(document.documentElement, active.value)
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
