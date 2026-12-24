import { normalize } from 'node:path'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { beforeAll, expect, it } from 'vitest'
import { resolveProjectTextLink } from '@src/lib/markdown/projectLinks'

beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
})

const source = normalize('/project/docs/guide.md')
const project = {
  name: 'project',
  path: normalize('/project'),
  children: ['part one.kcl', 'settings.json', 'docs/notes.md', 'image.png'].map(
    (name) => ({ name, path: normalize('/project/' + name), children: null })
  ),
}

it.each([
  ['../part%20one.kcl', '/project/part one.kcl'],
  ['../settings.json', '/project/settings.json'],
  ['notes.md', '/project/docs/notes.md'],
])('resolves %s relative to the current document', (href, path) => {
  expect(resolveProjectTextLink(source, href, project)).toBe(normalize(path))
})

it.each([
  '../image.png',
  'missing.md',
  '/project/docs/notes.md',
  'https://example.org/notes.md',
  '#heading',
  '%zz.md',
])('leaves %s to the normal link handler', (href) => {
  expect(resolveProjectTextLink(source, href, project)).toBeUndefined()
})

it('does not follow a link from a preview belonging to another project', () => {
  expect(
    resolveProjectTextLink(
      normalize('/other/guide.md'),
      '../project/settings.json',
      project
    )
  ).toBeUndefined()
})
