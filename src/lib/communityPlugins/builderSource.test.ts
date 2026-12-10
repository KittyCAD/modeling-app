import { expect, it } from 'vitest'
import {
  createBuilderSource,
  editBuilderManifest,
} from '@src/lib/communityPlugins/builderSource'
import {
  compilePlugin,
  parsePluginManifest,
} from '@src/lib/communityPlugins/source'
import { requireSuccess } from '@src/lib/editors/testViews'

const apply = (
  source: string,
  edit: { from: number; to: number; insert: string }
) => source.slice(0, edit.from) + edit.insert + source.slice(edit.to)

it.each(['hello.zds.ts', 'hello.zds.js'])(
  'keeps handwritten code outside the manifest in %s',
  async (path) => {
    const handwritten =
      '\n// Keep this helper.\nconst greeting = "handwritten"\n'
    const source = createBuilderSource(path) + handwritten
    const manifest = requireSuccess(parsePluginManifest(source))
    const withProfile = apply(
      source,
      requireSuccess(
        editBuilderManifest(source, {
          ...manifest,
          name: 'Hello',
          description: 'A greeting with "quotes", */ and\na new line.',
        })
      )
    )
    expect(withProfile.endsWith(handwritten)).toBe(true)
    const compiled = requireSuccess(await compilePlugin(withProfile))
    expect(compiled.manifest.description).toBe(
      'A greeting with "quotes", */ and\na new line.'
    )
    if (path.endsWith('.ts'))
      expect(withProfile).toContain('} satisfies Plugin')
  }
)

it('starts Rust plugins with typed metadata and an activation function', () => {
  const source = createBuilderSource('hello.zds.rs')
  expect(source).toContain('const METADATA: PluginMetadata')
  expect(source).toContain('export_plugin!(METADATA, activate)')
  expect(source).not.toContain('extern "C"')
})
