import { findPluginMetadata } from '@src/lib/communityPlugins/metadata'
import {
  MAX_PLUGIN_SOURCE_LENGTH,
  isRustPluginPath,
  parsePluginManifest,
  type PluginManifest,
} from '@src/lib/communityPlugins/source'
import { isErr } from '@src/lib/trap'

type SourceEdit = { from: number; to: number; insert: string }

function manifestText(manifest: PluginManifest): string {
  return `{
    id: ${JSON.stringify(manifest.id)},
    name: ${JSON.stringify(manifest.name)},
    description: ${JSON.stringify(manifest.description ?? '')},
    apiVersion: ${manifest.apiVersion},
    permissions: ${JSON.stringify(manifest.permissions)},
  }`
}

/** Replace the literal while retaining its export, type annotation, and activation source. */
export function editBuilderManifest(
  source: string,
  manifest: PluginManifest,
  path?: string
): SourceEdit | Error {
  if (source.length > MAX_PLUGIN_SOURCE_LENGTH)
    return new Error('Plugin source exceeds 128 KB.')
  if (isRustPluginPath(path))
    return new Error('Edit Rust plugin metadata in Code.')
  const object = findPluginMetadata(source)
  if (isErr(object)) return object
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
    apiVersion: 1,
    permissions: [],
  }
  if (isRustPluginPath(path)) {
    return `use zds_plugin::{Plugin, PluginMetadata, export_plugin};

const METADATA: PluginMetadata = PluginMetadata {
    id: "my-plugin",
    name: "My plugin",
    description: "",
    api_version: 1,
    permissions: &[],
};

fn activate(_plugin: &mut Plugin) {}

export_plugin!(METADATA, activate);
`
  }
  const metadata = manifestText(manifest)
  return `${ts ? "import type { Plugin } from '@zoo/zds-plugin'\n\n" : ''}export default {
  metadata: ${metadata},
  activate() {},
}${ts ? ' satisfies Plugin' : ''}
`
}
