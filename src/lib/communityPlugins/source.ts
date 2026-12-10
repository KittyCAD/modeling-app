import { isErr } from '@src/lib/trap'
import { isArray, isRecord } from '@src/lib/utils'
import type { PluginMetadata } from '@zoo/zds-plugin'
import {
  findPluginMetadata,
  readPluginMetadata,
} from '@src/lib/communityPlugins/metadata'

export type PluginManifest = PluginMetadata

interface PluginSourceText {
  manifest: PluginManifest
  source: string
}

export type PluginSource = PluginSourceText &
  (
    | { kind: 'javascript'; javascript: string }
    | { kind: 'rust'; wasm: Uint8Array }
  )

export const MAX_PLUGIN_SOURCE_LENGTH = 128_000

export const matchesJavaScriptPluginSource = ({ src }: { src: string }) =>
  /\.zds\.[jt]s$/i.test(src)

export const isRustPluginPath = (src?: string) =>
  !!src && /\.zds\.rs$/i.test(src)

export const matchesPluginSource = ({ src }: { src: string }) =>
  isRustPluginPath(src) || matchesJavaScriptPluginSource({ src })

export function parsePluginManifest(source: string): PluginManifest | Error {
  if (source.length > MAX_PLUGIN_SOURCE_LENGTH)
    return new Error('Plugin source exceeds 128 KB.')
  const object = findPluginMetadata(source)
  if (isErr(object)) return object
  return readManifestFields(readPluginMetadata(source, object))
}

export function readManifestFields(value: unknown): PluginManifest | Error {
  if (isErr(value)) return value
  if (!isRecord(value)) return new Error('Expected a plugin metadata object.')
  if (
    typeof value.id !== 'string' ||
    !/^[a-z][a-z0-9-]{0,63}$/.test(value.id) ||
    typeof value.name !== 'string' ||
    !value.name.trim() ||
    value.name.length > 120 ||
    value.apiVersion !== 1 ||
    !isArray(value.permissions) ||
    !value.permissions.every((entry) => typeof entry === 'string')
  ) {
    return new Error(
      'Expected id, name, apiVersion: 1, and a permissions array.'
    )
  }
  if (
    value.description !== undefined &&
    (typeof value.description !== 'string' || value.description.length > 2000)
  ) {
    return new Error(
      'Plugin description must be text of at most 2000 characters.'
    )
  }
  if (
    Object.keys(value).some(
      (key) =>
        !['id', 'name', 'description', 'apiVersion', 'permissions'].includes(
          key
        )
    )
  ) {
    return new Error('Unknown plugin metadata field.')
  }
  return {
    id: value.id,
    name: value.name,
    ...(typeof value.description === 'string' && value.description.trim()
      ? { description: value.description.trim() }
      : {}),
    apiVersion: 1,
    permissions: [...new Set(value.permissions)],
  }
}

/** Compilation inspects source but never executes it. Type-only SDK imports disappear here. */
export async function compilePlugin(
  source: string
): Promise<Extract<PluginSource, { kind: 'javascript' }> | Error> {
  const manifest = parsePluginManifest(source)
  if (isErr(manifest)) return manifest
  try {
    const { transform } = await import('sucrase')
    const { code } = transform(source, {
      transforms: ['typescript', 'imports'],
      filePath: `${manifest.id}.zds.ts`,
    })
    return { kind: 'javascript', manifest, javascript: code, source }
  } catch (cause) {
    return new Error(
      `Plugin compilation failed: ${isErr(cause) ? cause.message : String(cause)}`
    )
  }
}
