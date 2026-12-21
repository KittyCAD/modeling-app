import { expect, it, vi } from 'vitest'
import { FileNotFound } from '@src/lib/fileSystem/fileOperations'
import { personalDirectory } from '@src/lib/resources/directory'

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
    resources: personalDirectory(files, 'example.notes', 'zoo.dev', 'user-id'),
  }
}

it('creates directories only on first write and refuses paths outside the collection', async () => {
  const { files, resources } = setup()
  expect(await resources.list()).toEqual([])
  expect(files.createDirectory).not.toHaveBeenCalled()
  for (const name of ['..', '../notes', 'a/b', 'a\\b', 'CON.txt', 'x.']) {
    await expect(resources.write(name, 'test')).rejects.toThrow()
  }
  await resources.write('a.md', 'test')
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

it('checks the extension and account boundary before touching the filesystem', async () => {
  const { files } = setup()
  for (const [namespace, host, user] of [
    ['../notes', 'zoo.dev', 'alex'],
    ['notes', '..', 'alex'],
    ['notes', 'zoo.dev', 'a/b'],
  ]) {
    const resources = personalDirectory(files, namespace, host, user)
    await expect(resources.create('entry', 'value')).rejects.toThrow(
      'Invalid resource namespace'
    )
  }
  expect(files.stat).not.toHaveBeenCalled()
})

it('passes long names to the filesystem and filters reserved names from listings', async () => {
  const { files, resources } = setup()
  const name = 'a'.repeat(161) + '.md'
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
