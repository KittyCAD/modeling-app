import { useSignals } from '@preact/signals-react/runtime'
import type { SettingComponentProps } from '@src/lib/settings/settingsTypes'
import { paletteVariables } from '@src/lib/themes/palette'
import { colorPalettesFacet } from '@src/lib/themes/registry/contract'
import { settingsService } from '@src/registry/contracts/settings'
import { useSelector } from '@xstate/react'
import { useId } from 'react'

export function ColorPaletteInput({
  registry,
  value,
  updateValue,
}: SettingComponentProps<string>) {
  useSignals()
  const group = useId()
  const palettes = registry.get(colorPalettesFacet)
  const loading = useSelector(
    registry.optional(settingsService)?.actor,
    (state) => state?.matches('loadingUser')
  )
  return (
    <div
      role="radiogroup"
      aria-label="Color palette"
      className="flex flex-wrap gap-2"
    >
      {Array.from(palettes.values(), (palette) => (
        <label
          key={palette.id}
          className="flex cursor-pointer items-center gap-2 rounded-md border b-4 bg-default px-2 py-1.5 text-xs hover:bg-2 has-[:checked]:border-primary has-[:focus-visible]:outline has-[:focus-visible]:outline-primary has-[:disabled]:cursor-wait has-[:disabled]:opacity-50"
        >
          <input
            type="radio"
            className="h-3.5 w-3.5 accent-primary dark:[color-scheme:dark]"
            name={group}
            value={palette.id}
            disabled={loading}
            checked={palette.id === value}
            onChange={() => updateValue(palette.id)}
          />
          <span
            aria-hidden="true"
            className="palette-preview flex h-4 w-9 overflow-hidden rounded-sm"
            style={Object.fromEntries(paletteVariables(palette))}
          >
            <span className="flex-1 bg-chalkboard-20" />
            <span className="flex-1 bg-chalkboard-50" />
            <span className="flex-1 bg-chalkboard-90" />
          </span>
          {palette.label}
        </label>
      ))}
      {!palettes.has(value) && (
        <p className="w-full text-xs text-2">
          {value} is unavailable. Using Default until it returns.
        </p>
      )}
    </div>
  )
}
