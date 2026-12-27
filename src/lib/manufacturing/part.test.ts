import {
  capturePart,
  foreignImportMessage,
  parseSelection,
} from '@src/lib/manufacturing/part'
import { expect, it, vi } from 'vitest'

const project = { root: '/Assembly', pdfs: [] }

it('keeps the KCL entry and resolves its project-relative imports once', async () => {
  const read = vi.fn(async (path: string) => new Blob([path]))
  const part = await capturePart(
    'Assembly',
    'parts/plate.kcl',
    read,
    async (file) =>
      (await file.text()) === 'parts/plate.kcl'
        ? ['../length.kcl', '../length.kcl']
        : [],
    project
  )
  if (part instanceof Error) throw part
  expect(part.entry).toBe('parts/plate.kcl')
  expect(part.files.map(({ path }) => path)).toEqual([
    'parts/plate.kcl',
    'length.kcl',
  ])
  expect(read).toHaveBeenCalledTimes(2)
  expect(parseSelection([part])).toEqual([part])
  expect(parseSelection([part], 'revision')).toBeInstanceOf(Error)
})

it.each(['part.step', 'parts/PART.StP'])(
  'captures only the original bytes of %s',
  async (entry) => {
    const data = new Blob([Uint8Array.of(0, 255)])
    const read = vi.fn(async () => data)
    const imports = vi.fn(async () => [])
    const part = await capturePart('Assembly', entry, read, imports, project)
    if (part instanceof Error) throw part
    expect(part.files).toHaveLength(1)
    expect(part.files[0].data).toBe(data)
    expect(imports).not.toHaveBeenCalled()
    expect(parseSelection([part])).toEqual([part])
    const files = [...part.files, { path: 'helper.kcl', data }]
    expect(parseSelection([{ ...part, files }])).toBeInstanceOf(Error)
  }
)

it('does not read an unsupported entry, imported geometry or a path outside the project', async () => {
  for (const name of [
    'part.stl',
    '../PART.StP',
    '../other.kcl',
    '/outside.kcl',
    '.git/private.kcl',
    'C:\\private.kcl',
  ]) {
    const read = vi.fn(async (path: string) => new Blob([path]))
    const part = await capturePart(
      'Assembly',
      name,
      read,
      async () => [],
      project
    )
    expect(part).toBeInstanceOf(Error)
    expect(read).not.toHaveBeenCalled()
  }
  const read = vi.fn(async (path: string) => new Blob([path]))
  const result = await capturePart(
    'Assembly',
    'main.kcl',
    read,
    async () => ['insert.step'],
    project
  )
  expect(result).toEqual(new Error(foreignImportMessage))
  expect(read).not.toHaveBeenCalledWith('insert.step')
})

it('keeps contained KCL dependencies in a saved cloud archive', async () => {
  const read = vi.fn(async (path: string) => new Blob([path]))
  const part = await capturePart(
    'Assembly',
    'main.kcl',
    read,
    async (file) =>
      (await file.text()) === 'main.kcl' ? ['.helpers/dimensions.kcl'] : [],
    { ...project, id: 'cloud', version: 'pin' }
  )
  if (part instanceof Error) throw part
  expect(part.files.map((f) => f.path)).toEqual([
    'main.kcl',
    '.helpers/dimensions.kcl',
  ])
})

it('limits mixed selections to 100 distinct paths from one project', () => {
  const parts = Array.from({ length: 100 }, (_, i) => ({
    source: 'Assembly',
    entry: 'model-' + i + (i % 2 ? '.STEP' : '.kcl'),
    project: { ...project, id: 'project', version: 'save' },
    files: [],
  }))
  expect(parseSelection(parts)).toHaveLength(100)
  expect(
    parseSelection([...parts, { ...parts[0], entry: 'extra.stp' }])
  ).toBeInstanceOf(Error)
  expect(parseSelection([parts[0], parts[1], parts[1]])).toBeInstanceOf(Error)
})
