import { stringify } from 'smol-toml'
import {
  findPluginHeader,
  parsePluginManifest,
  type PluginManifest,
} from '@src/lib/communityPlugins/source'
import { isErr } from '@src/lib/trap'

type SourceEdit = { from: number; to: number; insert: string }

function manifestText(manifest: PluginManifest) {
  const text = stringify({
    id: manifest.id,
    name: manifest.name,
    description: manifest.description ?? '',
    api_version: manifest.apiVersion,
    permissions: [...manifest.permissions],
  })
  const header = `/* @zds-plugin\n${text.trimEnd()}\n*/`
  const parsed = parsePluginManifest(header)
  if (text.includes('*/'))
    return new Error(
      'Plugin metadata cannot contain a closing comment marker (*/).'
    )
  return isErr(parsed) ? parsed : header
}

/** Metadata edits replace the manifest while leaving the activation source intact. */
export function editBuilderManifest(
  source: string,
  manifest: PluginManifest
): SourceEdit | Error {
  const header = findPluginHeader(source)
  if (!header) return new Error('Add a plugin manifest in Code first.')
  const replacement = manifestText(manifest)
  if (isErr(replacement)) return replacement
  const from = header[0].indexOf('/*')
  return { from, to: header[0].length, insert: replacement }
}

export function createBuilderSource(path: string | undefined): string {
  const ts = !path?.toLowerCase().endsWith('.js')
  return `/* @zds-plugin
id = "my-plugin"
name = "My plugin"
description = ""
api_version = 1
permissions = []
*/
${ts ? "import type { Activate } from '@zoo/zds-plugin'\n\n" : "/** @type {import('@zoo/zds-plugin').Activate} */\n"}const activate${ts ? ': Activate' : ''} = () => {}

export default activate
`
}
