import {
  extractInterfaces,
  type TypedContracts,
} from '@src/lib/personalPlugins/interfaces'
import { readContracts } from '@src/lib/personalPlugins/capabilities'
import { isErr } from '@src/lib/trap'
import { isArray, isRecord } from '@src/lib/utils'
import {
  parsePermissions,
  type RequestedPermissions,
} from '@src/lib/personalPlugins/permissions'
import {
  findPluginMetadata,
  moduleLoadError,
  readPluginMetadata,
} from '@src/lib/personalPlugins/metadata'

declare const pluginId: unique symbol
export type PluginId = string & { readonly [pluginId]: true }

export function isPluginId(id: unknown): id is PluginId {
  return typeof id === 'string' && /^[a-z][a-z0-9-]{0,63}$/.test(id)
}

export function isPluginName(name: unknown): name is string {
  return typeof name === 'string' && !!name.trim() && name.length <= 120
}

export function isPluginDescription(text: unknown): text is string {
  return typeof text === 'string' && text.length <= 2000
}

export interface PluginManifest extends TypedContracts {
  readonly id: PluginId
  readonly name: string
  readonly version?: string
  readonly description?: string
  readonly apiVersion: 1
  readonly permissions: RequestedPermissions
}

// Keep the reviewed manifest, original text and generated code together.
// Installation saves the text. QuickJS runs the generated code. Permission
// checks use the parsed manifest even if the plugin mutates its own exports.
export interface PluginSource {
  readonly manifest: PluginManifest
  readonly source: string
  readonly javascript: string
}

// Parsing and compilation run in ZDS, outside QuickJS's memory budget.
// Bound the input before parsing. String length counts UTF-16 code units.
export const MAX_PLUGIN_SOURCE_LENGTH = 128_000

export { matchesPluginSource } from '@src/lib/personalPlugins/authoring'
export function parsePluginManifest(source: string): PluginManifest | Error {
  if (source.length > MAX_PLUGIN_SOURCE_LENGTH)
    return new Error('Plugin source exceeds 128 KB.')
  const object = findPluginMetadata(source)
  if (isErr(object)) return object
  const manifest = readManifestFields(readPluginMetadata(source, object))
  if (isErr(manifest)) return manifest
  const interfaces = extractInterfaces(source, manifest)
  if (isErr(interfaces)) return interfaces
  const permissions: readonly string[] = manifest.permissions.permissions
  if (
    permissions.includes('plugin.serve') &&
    (permissions.length !== 1 ||
      !manifest.provides?.length ||
      !manifest.provides.every((id) => interfaces?.services.has(id)))
  )
    return new Error(
      'Service plugins must describe every provided service and request only plugin.serve.'
    )
  if (
    permissions.includes('plugin.call') &&
    (permissions.some((p) => p !== 'plugin.call' && p !== 'ui.notify') ||
      !manifest.requires?.some((id) => interfaces?.services.has(id)))
  )
    return new Error(
      'Declare a typed service requirement. Calling plugins can only request plugin.call and ui.notify.'
    )
  if (permissions.includes('plugin.call')) manifest.exchange = 'call'
  if (permissions.includes('plugin.serve')) manifest.exchange = 'serve'
  return interfaces ? { ...manifest, interfaces } : manifest
}

/** Local releases use three decimal components. A digest still identifies the reviewed bytes. */
export function isReleaseVersion(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 64 &&
    /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/.test(value)
  )
}

// Keep unfamiliar permission names visible for review. Installation rejects
// unsupported requests. Silently dropping them would hide what the author asked for.
function readManifestFields(value: unknown): PluginManifest | Error {
  if (isErr(value)) return value
  if (!isRecord(value)) return new Error('Expected a plugin metadata object.')
  if (
    !isPluginId(value.id) ||
    !isPluginName(value.name) ||
    value.apiVersion !== 1 ||
    !isArray(value.permissions) ||
    !value.permissions.every((entry) => typeof entry === 'string')
  ) {
    return new Error(
      'Expected id, name, apiVersion: 1, and a permissions array.'
    )
  }
  if (value.version !== undefined && !isReleaseVersion(value.version))
    return new Error(
      'Use a release version like 1.2.0 (major.minor.patch), or omit version.'
    )
  if (
    value.description !== undefined &&
    !isPluginDescription(value.description)
  ) {
    return new Error(
      'Plugin description must be text of at most 2000 characters.'
    )
  }
  if (
    Object.keys(value).some(
      (key) =>
        ![
          'id',
          'name',
          'description',
          'version',
          'provides',
          'requires',
          'apiVersion',
          'permissions',
        ].includes(key)
    )
  ) {
    return new Error('Unknown plugin metadata field.')
  }
  const contracts = readContracts(value.id, value)
  if (isErr(contracts)) return contracts
  return {
    ...contracts,
    id: value.id,
    name: value.name,
    ...(value.version ? { version: value.version } : {}),
    ...(typeof value.description === 'string' && value.description.trim()
      ? { description: value.description.trim() }
      : {}),
    apiVersion: 1,
    permissions: parsePermissions(value.permissions),
  }
}

/** Compilation inspects source but never executes it. Type-only SDK imports disappear here. */
export async function compilePlugin(
  source: string
): Promise<PluginSource | Error> {
  const manifest = parsePluginManifest(source)
  if (isErr(manifest)) return manifest
  try {
    const { transform } = await import('sucrase')
    const { code } = transform(source, {
      transforms: ['typescript', 'imports'],
      filePath: `${manifest.id}.zds.ts`,
    })
    const error = moduleLoadError(code)
    return error ?? { manifest, javascript: code, source }
  } catch (cause) {
    return new Error(
      `Plugin compilation failed: ${isErr(cause) ? cause.message : String(cause)}`
    )
  }
}
