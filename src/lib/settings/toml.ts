import { isArray } from '@src/lib/utils'
import { parse, stringify, TomlError } from 'smol-toml'
import { baseUnitsUnion } from '@src/lib/settings/settingsTypes'

function table(value: unknown): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === 'object' &&
    !isArray(value) &&
    !(value instanceof Date)
  )
}

/** Keep foreign sections intact. Individual domain codecs decode their own fields. */
export function parseSettingsToml(source: string) {
  try {
    const document = parse(source)
    const { settings } = document
    if (settings === undefined) return document
    if (!table(settings)) return new Error('Expected a settings table')
    for (const section of ['app', 'modeling', 'meta']) {
      if (settings[section] !== undefined && !table(settings[section]))
        return new Error(`Expected a settings.${section} table`)
    }
    const modeling = settings.modeling
    if (table(modeling)) {
      const unit = modeling.base_unit
      if (
        unit !== undefined &&
        !baseUnitsUnion.some((candidate) => candidate === unit)
      ) {
        const line = source
          .split('\n')
          .findIndex((row) =>
            /^\s*(?:settings\.modeling\.)?base_unit\s*=/.test(row)
          )
        return new Error(
          `Unknown length unit ${String(unit)}${line < 0 ? '' : ' at line ' + (line + 1)}`
        )
      }
    }
    return document
  } catch (error) {
    if (error instanceof TomlError)
      return new Error(`TOML error at line ${error.line}: ${error.message}`, {
        cause: error,
      })
    return error instanceof Error ? error : new Error(String(error))
  }
}

/** Remove only keys owned by installed contributors, including explicit resets. */
export function updateSettingsToml(
  existing: { settings?: unknown },
  next: { settings?: unknown },
  owned: readonly { sectionKey: string; tomlKey: string }[],
  level: 'user' | 'project',
  ownsTheme = level === 'user'
) {
  const settings: Record<string, unknown> = Object.create(null)
  if (table(existing.settings)) {
    for (const [key, section] of Object.entries(existing.settings)) {
      settings[key] = table(section) ? { ...section } : section
    }
  }
  for (const { sectionKey, tomlKey } of owned) {
    const section = settings[sectionKey]
    if (!table(section)) continue
    delete section[tomlKey]
    if (!Object.keys(section).length) delete settings[sectionKey]
  }
  const app = settings.app
  if (table(app) && table(app.appearance) && ownsTheme) {
    const appearance = { ...app.appearance }
    delete appearance.theme
    if (Object.keys(appearance).length) app.appearance = appearance
    else delete app.appearance
  }
  if (table(next.settings)) {
    for (const [key, section] of Object.entries(next.settings)) {
      const previous = settings[key]
      if (!table(previous) || !table(section)) {
        settings[key] = section
        continue
      }
      const merged = { ...previous, ...section }
      if (
        key === 'app' &&
        table(previous.appearance) &&
        table(section.appearance)
      )
        merged.appearance = { ...previous.appearance, ...section.appearance }
      settings[key] = merged
    }
  }
  return stringify({ ...existing, settings })
}
