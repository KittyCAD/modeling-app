import { normalize } from 'node:path'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { beforeAll, expect, it } from 'vitest'
import { resolveProjectTextLink } from '@src/lib/markdown/projectLinks'

beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
})

const source = normalize('/project/docs/guide.md')
const files = [
  'part one.kcl',
  'settings.json',
  'docs/notes.md',
  'image.png',
].map((name) => ({ path: normalize('/project/' + name) }))

it.each([
  ['../part%20one.kcl', '/project/part one.kcl'],
  ['../settings.json', '/project/settings.json'],
  ['notes.md', '/project/docs/notes.md'],
])('resolves %s relative to the current document', (href, path) => {
  expect(resolveProjectTextLink(source, href, files)).toBe(normalize(path))
})

it.each([
  '../image.png',
  'missing.md',
  '/project/docs/notes.md',
  'https://example.org/notes.md',
  '#heading',
  '%zz.md',
])('leaves %s to the normal link handler', (href) => {
  expect(resolveProjectTextLink(source, href, files)).toBeUndefined()
})
