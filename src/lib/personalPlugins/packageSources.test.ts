import { beforeAll, expect, it } from 'vitest'
import { signal } from '@preact/signals-core'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import {
  capturePackage,
  editorEntry,
} from '@src/lib/personalPlugins/packageSources'
import { parsePluginManifest } from '@src/lib/personalPlugins/source'
import type { ProjectSourcesService } from '@src/lib/projectSession/next/contract'
import hello from '@src/lib/personalPlugins/examples/hello.zds.ts?raw'

beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
})

const prefix = '/project/My files/'
const entry = prefix + 'parts.zds.ts'
const source = `export default {
metadata:{id:'parts',name:'Parts',apiVersion:1,permissions:[]},
editor:{controller:'./logic.ts',view:'./panel.tsx'}
} satisfies Plugin`

function capture(
  contents = source,
  changes: Record<string, string> = {},
  active = 'parts.zds.ts'
) {
  const files: Record<string, string> = {
    'parts.zds.ts': contents,
    'logic.ts': "import './layout'",
    'layout.ts': "export * from './shared'",
    'shared.ts': 'export const unit=1',
    'panel.tsx':
      "import React from 'react';import './shared';import './controller.generated'",
    'unrelated.ts': 'broken ???',
    'another.zds.ts': source,
    ...changes,
  }
  const inputs: ProjectSourcesService = {
    revision: signal(0),
    async capture({ document, include }) {
      const bytes = new Map<string, Uint8Array>()
      for (const [file, text] of Object.entries(files)) {
        if (await include?.(prefix + file)) {
          expect(file).not.toMatch(/unrelated|another/)
          bytes.set(prefix + file, new TextEncoder().encode(text))
        }
      }
      bytes.set(prefix + active, new TextEncoder().encode(document.contents))
      return { src: prefix + active, files: bytes }
    },
  }
  return capturePackage(
    inputs,
    entry,
    {
      src: prefix + active,
      contents: active === 'parts.zds.ts' ? contents : 'unsaved',
    },
    Object.keys(files).map((file) => prefix + file),
    new AbortController().signal
  )
}

it('distinguishes a desktop editor entry from an installable Hello plugin', () => {
  expect(editorEntry(entry, source)).toBe(true)
  expect(editorEntry('Folder.zds.plugin/logic.ts', source)).toBe(false)
  expect(editorEntry(entry, hello)).toBe(false)
  expect(parsePluginManifest(hello)).not.toBeInstanceOf(Error)
  expect(parsePluginManifest(source)).toBeInstanceOf(Error)
  expect(
    editorEntry(entry, source.replace('editor:', 'activate(){}, editor:'))
  ).toBe(false)
})

it('follows static imports and re-exports independently for each VM using open edits', async () => {
  const result = await capture(source, {}, 'shared.ts')
  if (result instanceof Error) throw result
  expect(result.name).toBe('Parts')
  expect(result.members).toHaveLength(5)
  expect(result.sources.controller.entry).toBe('logic.ts')
  expect(result.sources.view.entry).toBe('panel.tsx')
  expect(Object.keys(result.sources.controller.files)).toEqual([
    'logic.ts',
    'layout.ts',
    'shared.ts',
  ])
  expect(Object.keys(result.sources.view.files)).toEqual([
    'panel.tsx',
    'shared.ts',
  ])
  expect(result.sources.view.files['shared.ts']).toBe('unsaved')
})

it.each(['../secret', 'electron', './panel', './missing', './another.zds.ts'])(
  'rejects controller import %s',
  async (id) => {
    expect(
      await capture(source, { 'logic.ts': "import '" + id + "'" })
    ).toBeInstanceOf(Error)
  }
)

it('rejects dynamic entry paths, ambiguous imports and permission requests', async () => {
  expect(
    await capture(source.replace("'./logic.ts'", 'getPath()'))
  ).toBeInstanceOf(Error)
  expect(await capture(source, { 'layout.tsx': '' })).toBeInstanceOf(Error)
  expect(
    await capture(
      source.replace('permissions:[]', "permissions:['model.read']")
    )
  ).toBeInstanceOf(Error)
})

it('only exposes the declared controller alias to view modules', async () => {
  const view = "import { useController } from './logic.generated'"
  const result = await capture(source, { 'panel.tsx': view })
  if (result instanceof Error) throw result
  expect(result.sources.view.files).toEqual({ 'panel.tsx': view })
  expect(
    await capture(source, { 'panel.tsx': "import './other.generated'" })
  ).toBeInstanceOf(Error)
  expect(
    await capture(source, { 'logic.ts': "import './logic.generated'" })
  ).toBeInstanceOf(Error)
})
