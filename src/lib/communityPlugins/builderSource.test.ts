import { expect, it } from 'vitest'
import {
  createBuilderSource,
  editBuilderBlocks,
  editBuilderManifest,
  readBuilderBlocks,
  type BuilderBlock,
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
  'keeps handwritten code outside the editable ranges in %s',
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
          description: 'A greeting with "quotes" and\na new line.',
        })
      )
    )
    const next: BuilderBlock[] = [
      {
        kind: 'command',
        id: 'hello',
        title: 'Say hello',
        message: 'Hello\nworld!',
      },
    ]
    const withBlocks = apply(
      withProfile,
      requireSuccess(editBuilderBlocks(withProfile, next))
    )
    expect(withBlocks.endsWith(handwritten)).toBe(true)
    expect(requireSuccess(readBuilderBlocks(withBlocks))?.blocks).toEqual(next)
    const compiled = requireSuccess(await compilePlugin(withBlocks))
    expect(compiled.manifest.description).toBe(
      'A greeting with "quotes" and\na new line.'
    )
    expect(
      editBuilderManifest(source, { ...manifest, name: 'Bad */ header' })
    ).toBeInstanceOf(Error)
  }
)

it('leaves block declarations with handwritten expressions to Code', () => {
  const source = createBuilderSource('hello.zds.ts').replace(
    'readonly Block[] = []',
    'readonly Block[] = makeBlocks()'
  )
  expect(editBuilderBlocks(source, [])).toBeInstanceOf(Error)
})
