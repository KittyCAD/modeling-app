import { facet } from '../core/architecture.ts'

interface SettingFields {
  readonly id: string
  readonly label: string
  readonly group: string
  readonly description?: string
}

export interface ToggleSetting extends SettingFields {
  readonly defaultValue: boolean
  readonly options?: undefined
}

export interface ChoiceSetting<T extends string = string> extends SettingFields {
  readonly defaultValue: T
  readonly options: readonly { readonly label: string; readonly value: T }[]
}

export type Setting = ToggleSetting | ChoiceSetting

export const settingsDefinitions = facet((items: readonly Setting[]) => {
  const ids = new Set<string>()
  for (const setting of items) {
    if (ids.has(setting.id)) throw new Error(`Duplicate setting: ${setting.id}`)
    ids.add(setting.id)
  }
  return items
})
