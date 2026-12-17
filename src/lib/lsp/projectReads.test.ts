import { signal } from '@preact/signals-core'
import { projectReads } from '@src/lib/lsp/projectReads'
import { expect, it, vi } from 'vitest'

vi.mock('@src/lib/fs-zds', async () => ({
  default: (await import('node:path')).win32,
}))

it('keeps case-sensitive cloud buffers distinct with Windows path semantics', async () => {
  const root = 'C:\\Cloud\\project'
  const folder = `${root}\\parts`
  const readBytes = vi.fn(async (relative: string) =>
    new TextEncoder().encode(relative)
  )
  const editor = (name: string) => ({
    src: signal(`${folder}\\${name}`),
    contents: signal(`unsaved ${name}`),
  })
  const part = editor('part.kcl')
  const buffers = new Set([editor('Part.kcl'), part])
  const files = projectReads(
    {
      signal: new AbortController().signal,
      caseSensitive: true,
      root: () => ({
        path: root,
        name: 'project',
        children: [
          {
            path: folder,
            name: 'parts',
            children: ['Part.kcl', 'part.kcl'].map((name) => ({
              path: `${folder}\\${name}`,
              name,
              children: null,
            })),
          },
        ],
      }),
      readBytes,
    },
    buffers
  )

  const read = async (path: string) =>
    new TextDecoder().decode(await files.readFile(path))
  expect(await read('c:/Cloud/project/parts/part.kcl')).toBe('unsaved part.kcl')
  expect(await read('c:/Cloud/project/parts/Part.kcl')).toBe('unsaved Part.kcl')
  buffers.delete(part)
  expect(await read('c:/Cloud/project/parts/part.kcl')).toBe('parts\\part.kcl')
  expect(await read('c:/Cloud/project/parts/Part.kcl')).toBe('unsaved Part.kcl')
  expect(await read('c:/Cloud/project/parts/PART.kcl')).toBe('parts\\PART.kcl')
  expect(await files.exists('c:/Cloud/project/PARTS/part.kcl')).toBe(false)
  expect(await files.listFiles?.(root)).toEqual([
    `${folder}\\Part.kcl`,
    `${folder}\\part.kcl`,
  ])
})
