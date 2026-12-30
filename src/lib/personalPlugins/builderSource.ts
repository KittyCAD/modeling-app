import type { PluginMetadata as PluginManifest } from '@zoo/zds-plugin'
import { findPluginMetadata } from '@src/lib/personalPlugins/metadata'
import {
  isPluginId,
  MAX_PLUGIN_SOURCE_LENGTH,
  parsePluginManifest,
} from '@src/lib/personalPlugins/source'
import { isErr } from '@src/lib/trap'

type SourceEdit = { from: number; to: number; insert: string }

function manifestText(manifest: PluginManifest): string {
  const optionalFields = (['version', 'provides', 'requires'] as const)
    .filter((key) => manifest[key] !== undefined)
    .map((key) => `\n    ${key}: ${JSON.stringify(manifest[key])},`)
    .join('')
  return `{
    id: ${JSON.stringify(manifest.id)},
    name: ${JSON.stringify(manifest.name)},${optionalFields}
    description: ${JSON.stringify(manifest.description ?? '')},
    apiVersion: ${manifest.apiVersion},
    permissions: ${JSON.stringify(manifest.permissions)},
  }`
}

/** Replace the literal while retaining its export, type annotation, and activation source. */
export function editBuilderManifest(
  source: string,
  manifest: PluginManifest
): SourceEdit | Error {
  if (source.length > MAX_PLUGIN_SOURCE_LENGTH)
    return new Error('Plugin source exceeds 128 KB.')
  const object = findPluginMetadata(source)
  if (isErr(object)) return object
  if (!isPluginId(manifest.id))
    return new Error(
      'Plugin ID must start with a lowercase letter. Use up to 64 lowercase letters, digits or hyphens.'
    )
  const insert = manifestText(manifest)
  const parsed = parsePluginManifest(
    `export default { metadata: ${insert}, activate() {} }`
  )
  if (isErr(parsed)) return parsed
  return { from: object.from, to: object.to, insert }
}

export function createBuilderSource(path: string | undefined): string {
  const ts = !path?.toLowerCase().endsWith('.js')
  const manifest: PluginManifest = {
    id: 'my-plugin',
    name: 'My plugin',
    version: '0.1.0',
    apiVersion: 1,
    permissions: [],
  }
  const metadata = manifestText(manifest)
  return `${ts ? "import type { Plugin } from '@zoo/zds-plugin'\n\n" : ''}export default {
  metadata: ${metadata},
  activate() {},
}${ts ? ' satisfies Plugin' : ''}
`
}
