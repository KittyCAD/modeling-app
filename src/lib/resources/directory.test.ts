import { expect, expectTypeOf, it, vi } from 'vitest'
import { FileNotFound } from '@src/lib/fileSystem/fileOperations'
import {
  parseResourceName,
  personalDirectory,
  type ResourceName,
} from '@src/lib/resources/directory'

vi.mock('@src/lib/desktop', () => ({
  getAppSettingsFilePath: async () => '/user/settings.toml',
}))
vi.mock('@src/lib/fs-zds', () => ({
  default: {
    dirname: () => '/user',
    join: (...parts: string[]) =>
      parts.reduce((left, right) => left + '/' + right),
  },
}))

function resource(input: string) {
  const name = parseResourceName(input)
  if (name instanceof Error) throw name
  return name
}

function setup() {
  const directories = new Set<string>()
  const stat = vi.fn(async (path: string) => {
    if (!directories.has(path))
      return Promise.reject(
        new FileNotFound({
          operation: 'stat',
          path,
          message: 'Missing',
          cause: undefined,
        })
      )
    return {
      kind: 'directory' as const,
      device: 0,
      inode: 0,
      size: 0,
      accessedAt: 0,
      modifiedAt: 0,
      changedAt: 0,
      createdAt: 0,
    }
  })
  const files = {
    stat,
    rename: vi.fn(),
    readFile: vi.fn(),
    createFile: vi.fn(),
    writeFile: vi.fn(),
    remove: vi.fn(),
    readDirectory: vi.fn(),
    createDirectory: vi.fn(async (path: string) => {
      directories.add(path)
    }),
  }
  return {
    files,
    resources: personalDirectory(
      files,
      resource('example.notes'),
      resource('zoo.dev'),
      resource('user-id')
    ),
  }
}

it('creates directories only on first write', async () => {
  const { files, resources } = setup()
  expect(await resources.list()).toEqual([])
  expect(files.createDirectory).not.toHaveBeenCalled()
  await resources.write(resource('a.md'), 'test')
  expect(files.writeFile.mock.calls).toEqual([
    [
      '/user/resources/example.notes/zoo.dev/user-id/a.md',
      new TextEncoder().encode('test'),
    ],
  ])
  expect(files.stat).toHaveBeenCalledWith('/user/resources', {
    followSymlinks: false,
  })
})

it.each(['', '..', '../notes', 'a/b', 'a\\b', 'CON.txt', 'x.'])(
  'rejects invalid resource name %s at the boundary',
  (input) => {
    expect(parseResourceName(input)).toBeInstanceOf(Error)
  }
)

it('keeps parsed names across directory operations', () => {
  type Directory = ReturnType<typeof personalDirectory>
  type Operation = Directory['read' | 'write' | 'create' | 'remove']
  expectTypeOf<Parameters<Operation>[0]>().toEqualTypeOf<ResourceName>()
  expectTypeOf<Directory['list']>().returns.resolves.toEqualTypeOf<
    readonly ResourceName[]
  >()
})

it('passes long names to the filesystem and filters reserved names from listings', async () => {
  const { files, resources } = setup()
  const name = resource('a'.repeat(161) + '.md')
  await resources.write(name, 'text')
  expect(files.writeFile).toHaveBeenCalledWith(
    '/user/resources/example.notes/zoo.dev/user-id/' + name,
    new TextEncoder().encode('text')
  )
  files.readDirectory.mockResolvedValue([
    name,
    'Aux.tar.gz',
    'lpt2',
    'com10.txt',
    'x.',
  ])
  expect(await resources.list()).toEqual([name, 'com10.txt'])
})

it('keeps staged replacements inside the captured account', async () => {
  const { files, resources } = setup()
  await expect(
    resources.managed.replace('next.tmp', '../outside')
  ).rejects.toThrow()
  expect(files.rename).not.toHaveBeenCalled()
  await resources.managed.replace('next.tmp', 'installed.toml')
  const root = '/user/resources/example.notes/zoo.dev/user-id/'
  expect(files.rename).toHaveBeenCalledWith(
    root + 'next.tmp',
    root + 'installed.toml',
    { overwrite: true }
  )
})
