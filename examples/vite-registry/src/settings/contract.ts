import { facet } from '../core/architecture.ts'

export interface ToggleSetting {
  readonly id: string
  readonly label: string
  readonly group: string
  readonly description?: string
  readonly defaultValue: boolean
}

export const settingsDefinitions = facet((items: readonly ToggleSetting[]) => {
  const ids = new Set<string>()
  for (const setting of items) {
    if (ids.has(setting.id)) throw new Error(`Duplicate setting: ${setting.id}`)
    ids.add(setting.id)
  }
  return items
})
