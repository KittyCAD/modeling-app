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

it('does not read a non-KCL entry, foreign geometry or a path outside the project', async () => {
  for (const name of [
    'part.step',
    'PART.StP',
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
