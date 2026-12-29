/** Public authoring contracts contain guest values, never live ZDS services or React components. */
export interface PluginMetadata {
  id: string
  name: string
  description?: string
  /** Optional release label, e.g. "1.3.0". Independent of the host API. */
  version?: string
  /** Bundle private code into this file. Runtime dependencies are unsupported. */
  dependencies?: never
  apiVersion: 1
  permissions: readonly string[]
}

export interface Plugin {
  metadata: PluginMetadata
  activate: Activate
}

export interface CommandContribution {
  id: string
  title: string
  run: () => void
}

export type SettingValue = string | boolean | number

/** User-scoped, host-rendered fields. Definitions describe data, never executable UI. */
export type SettingDefinition = {
  title: string
  description?: string
} & (
  | { type: 'string'; default: string; maxLength?: number }
  | { type: 'boolean'; default: boolean }
  | { type: 'number'; default: number; min?: number; max?: number }
)

export interface SettingsContribution {
  fields: Readonly<Record<string, SettingDefinition>>
}

/** Each API v1 shorthand is pinned to one contract major. Never follow the latest adapter. */
export interface ContributionVersions {
  command: 1
  settings: 1
}
export interface Contributions {
  command: CommandContribution
  settings: SettingsContribution
}

/** API version 1. Register during activation; command handlers run only on host invocation. */
export interface PluginAPI {
  contribute: <K extends keyof Contributions>(
    kind: K,
    value: Contributions[K]
  ) => void
  ui: {
    /** Requires the declared and granted `ui.notify` permission. */
    notify: (message: string) => void
  }
  /** Read current values of this installation's declared settings. No additional permission is needed. */
  settings: {
    getString: (key: string) => string
    getBoolean: (key: string) => boolean
    getNumber: (key: string) => number
  }
}

export type Activate = (zds: PluginAPI) => void
