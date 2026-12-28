import type { JsonValue } from '@rust/kcl-lib/bindings/serde_json/JsonValue'
import { Setting } from '@src/lib/settings/Setting'
import type { SettingProps } from '@src/lib/settings/settingsTypes'

export type ExtensionSettingTomlBinding = {
  sectionKey: string
  tomlKey: string
  fromToml: (value: JsonValue | undefined) => unknown
  toToml: (value: unknown) => JsonValue | undefined
}

export interface ExtensionSettingDefinition<T = any> {
  createSetting: () => Setting<T>
  userToml?: ExtensionSettingTomlBinding
  projectToml?: ExtensionSettingTomlBinding
}

export type ExtensionSettingsContribution = Record<
  string,
  Record<string, ExtensionSettingDefinition>
>

export type ResolvedExtensionSettings = ExtensionSettingsContribution

/** Domain contributions carry constructors, never shared mutable Setting instances. */
export function defineSetting<T>(
  props: SettingProps<T>,
  storage: Pick<ExtensionSettingDefinition<T>, 'userToml' | 'projectToml'> = {}
): ExtensionSettingDefinition<T> {
  return { createSetting: () => new Setting(props), ...storage }
}

export function mergeExtensionSettings(
  inputs: readonly ExtensionSettingsContribution[]
): ResolvedExtensionSettings {
  return inputs.reduce<ResolvedExtensionSettings>((merged, contribution) => {
    Object.entries(contribution).forEach(([category, settings]) => {
      const entries = (merged[category] ??= Object.create(null))
      for (const [name, definition] of Object.entries(settings)) {
        if (Object.hasOwn(entries, name)) {
          // A facet cannot publish a partial configuration when identities conflict.
          // eslint-disable-next-line suggest-no-throw/suggest-no-throw
          throw new Error(`Duplicate setting: ${category}.${name}`)
        }
        entries[name] = definition
      }
    })

    return merged
  }, Object.create(null))
}

/** Each instance gets independent user and project signals. */
export function instantiateSettings<
  D extends Record<string, ExtensionSettingDefinition>,
>(definitions: D) {
  return Object.fromEntries(
    Object.entries(definitions).map(([key, definition]) => [
      key,
      definition.createSetting(),
    ])
  ) as { [K in keyof D]: ReturnType<D[K]['createSetting']> }
}

function createBooleanTomlBinding({
  sectionKey,
  tomlKey,
}: {
  sectionKey: string
  tomlKey: string
}): ExtensionSettingTomlBinding {
  return {
    sectionKey,
    tomlKey,
    fromToml: (value) => (typeof value === 'boolean' ? value : undefined),
    toToml: (value) => (typeof value === 'boolean' ? value : undefined),
  }
}

export function defineBooleanExtensionSetting({
  userToml,
  projectToml,
  ...props
}: Omit<SettingProps<boolean>, 'validate'> & {
  userToml?: { sectionKey: string; tomlKey: string }
  projectToml?: { sectionKey: string; tomlKey: string }
}): ExtensionSettingDefinition<boolean> {
  return defineSetting<boolean>(
    {
      ...props,
      validate: (value) => typeof value === 'boolean',
    },
    {
      userToml: userToml ? createBooleanTomlBinding(userToml) : undefined,
      projectToml: projectToml
        ? createBooleanTomlBinding(projectToml)
        : undefined,
    }
  )
}

/** TOML ownership is separate from visibility. Some user-only editors still
 * read and preserve values written by older projects. */
export function stored(
  sectionKey: string,
  tomlKey: string,
  codec:
    | 'string'
    | 'number'
    | 'boolean'
    | Pick<ExtensionSettingTomlBinding, 'fromToml' | 'toToml'>,
  project = false
) {
  const binding: ExtensionSettingTomlBinding =
    typeof codec === 'string'
      ? {
          sectionKey,
          tomlKey,
          fromToml: (value) => (typeof value === codec ? value : undefined),
          toToml: (value) =>
            typeof value === codec
              ? (value as string | number | boolean)
              : undefined,
        }
      : { sectionKey, tomlKey, ...codec }
  return { userToml: binding, projectToml: project ? binding : undefined }
}
