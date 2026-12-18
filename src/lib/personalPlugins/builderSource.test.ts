import { expect, it } from 'vitest'
import {
  createBuilderSource,
  editBuilderManifest,
} from '@src/lib/personalPlugins/builderSource'
import {
  compilePlugin,
  parsePluginManifest,
} from '@src/lib/personalPlugins/source'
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
          provides: ['my-plugin/hello@1'],
          requires: ['other/catalog@2'],
          description: 'A greeting with "quotes", */ and\na new line.',
        })
      )
    )
    expect(withProfile.endsWith(handwritten)).toBe(true)
    const compiled = requireSuccess(await compilePlugin(withProfile))
    expect(compiled.manifest.provides).toEqual(['my-plugin/hello@1'])
    expect(compiled.manifest.requires).toEqual(['other/catalog@2'])
    expect(compiled.manifest.description).toBe(
      'A greeting with "quotes", */ and\na new line.'
    )
    if (path.endsWith('.ts'))
      expect(withProfile).toContain('} satisfies Plugin')
  }
)
