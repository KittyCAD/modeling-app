import { useSignals } from '@preact/signals-react/runtime'
import type { SettingComponentProps } from '@src/lib/settings/settingsTypes'
import { darkModeMatcher, getSystemTheme, Themes } from '@src/lib/theme'
import {
  colorPalettesFacet,
  resolvePalette,
  type PaletteColors,
} from '@src/lib/themes/registry/contract'
import { settingsService } from '@src/registry/contracts/settings'
import { useSelector } from '@xstate/react'
import { useId, useSyncExternalStore } from 'react'

function watchSystemMode(update: () => void) {
  darkModeMatcher?.addEventListener('change', update)
  return () => darkModeMatcher?.removeEventListener('change', update)
}

function PalettePreview({
  colors,
  dark,
}: {
  colors?: PaletteColors
  dark: boolean
}) {
  const surface = dark ? 'bg-chalkboard-100' : 'bg-chalkboard-10'
  return (
    <span
      aria-hidden="true"
      className={`palette-preview flex h-9 w-full gap-0.5 overflow-hidden rounded p-0.5 ${dark ? 'bg-chalkboard-90' : 'bg-chalkboard-30'}`}
      style={{ backgroundColor: colors?.frame }}
    >
      <span
        className={`w-1/5 rounded-sm ${surface}`}
        style={{ backgroundColor: colors?.panel }}
      />
      <span
        className={`flex-1 rounded-sm ${surface}`}
        style={{ backgroundColor: colors?.canvas }}
      />
      <span
        className={`flex w-2/5 flex-col justify-evenly rounded-sm px-1.5 ${surface}`}
        style={{ backgroundColor: colors?.editor }}
      >
        <span
          className="h-0.5 w-2/3 rounded bg-warn-60"
          style={{ backgroundColor: colors?.keyword }}
        />
        <span
          className="ml-1 h-0.5 rounded bg-liquid-50"
          style={{ backgroundColor: colors?.string }}
        />
        <span
          className="h-0.5 w-1/2 rounded bg-river-60"
          style={{ backgroundColor: colors?.number }}
        />
      </span>
    </span>
  )
}

export function ColorPaletteInput({
  registry,
  value,
  updateValue,
  settingsContext,
}: SettingComponentProps<string>) {
  useSignals()
  const group = useId()
  const palettes = registry.get(colorPalettesFacet)
  const { theme } = settingsContext.app
  const preference = theme.user ?? theme.default
  const system = useSyncExternalStore(watchSystemMode, getSystemTheme)
  const mode = preference === Themes.System ? system : preference
  const loading = useSelector(
    registry.optional(settingsService)?.actor,
    (state) => state?.matches('loadingUser')
  )
  return (
    <div
      role="radiogroup"
      aria-label="Color palette"
      className="grid w-full grid-cols-[repeat(auto-fit,minmax(max(9rem,23%),1fr))] gap-2"
    >
      {Array.from(palettes.values(), (palette) => (
        <label
          key={palette.id}
          className="flex cursor-pointer flex-col gap-1.5 rounded-md border b-4 bg-default p-1.5 text-xs hover:bg-2 has-[:checked]:border-current has-[:checked]:text-link has-[:focus-visible]:outline has-[:disabled]:cursor-wait has-[:disabled]:opacity-50"
        >
          <PalettePreview
            colors={resolvePalette(palette, mode).colors}
            dark={mode === Themes.Dark}
          />
          <span className="flex items-center gap-1.5">
            <input
              type="radio"
              className="h-3.5 w-3.5 accent-current dark:[color-scheme:dark]"
              name={group}
              value={palette.id}
              disabled={loading}
              checked={palette.id === value}
              onChange={() => updateValue(palette.id)}
            />
            {palette.label}
          </span>
        </label>
      ))}
      {!palettes.has(value) && (
        <p className="col-span-full text-xs text-2">
          {value} is unavailable. Using Default until it returns.
        </p>
      )}
    </div>
  )
}
