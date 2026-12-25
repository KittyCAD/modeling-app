import type { FileContents, FileStat } from '@src/lib/fileSystem/fileOperations'
import type { Project } from '@src/lib/projectSession/next/types'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const platform = vi.hoisted((): { value: 'posix' | 'win32' } => ({
  value: 'posix',
}))
vi.mock('@src/lib/fs-zds', async () => {
  const paths = await import('node:path')
  return {
    default: {
      dirname: (path: string) => paths[platform.value].dirname(path),
      basename: (path: string) => paths[platform.value].basename(path),
      join: (...parts: string[]) => paths[platform.value].join(...parts),
      resolve: (...parts: string[]) => paths[platform.value].resolve(...parts),
      relative: (root: string, path: string) =>
        paths[platform.value].relative(root, path),
      get sep() {
        return paths[platform.value].sep
      },
    },
  }
})

function project(path: string, canWrite = true): Project {
  return {
    contents: { name: 'project', path, children: [] },
    metadata: { title: 'Project', readWriteAccess: canWrite },
  }
}

function setup() {
  const storage = {
    stat: vi.fn(
      async (path: string): Promise<FileStat> => ({
        kind: path.endsWith('.md') ? 'file' : 'directory',
        device: 0,
        inode: 0,
        size: 0,
        accessedAt: 0,
        modifiedAt: 0,
        changedAt: 0,
        createdAt: 0,
      })
    ),
    readDirectory: vi.fn(
      async (_path: string): Promise<readonly string[]> => []
    ),
    readFile: vi.fn(
      async (_path: string): Promise<Uint8Array> =>
        new TextEncoder().encode('contents')
    ),
    writeFile: vi.fn(async (_path: string, _contents: FileContents) => {}),
  }
  const service = createProjectSessionService(storage)
  return { storage, service }
}

describe('project sessions', () => {
  beforeEach(() => {
    platform.value = 'posix'
  })

  it('lists all nested files without filtering formats or accessing storage', () => {
    const { storage, service } = setup()
    const main = { name: 'main.kcl', path: '/project/main.kcl', children: null }
    const image = {
      name: 'image.png',
      path: '/project/assets/image.png',
      children: null,
    }
    const unknown = {
      name: 'file.unknown',
      path: '/project/assets/file.unknown',
      children: null,
    }
    const current = project('/project')
    current.contents.children = [
      main,
      { name: 'assets', path: '/project/assets', children: [image, unknown] },
      { name: 'empty.txt', path: '/project/empty.txt', children: [] },
    ]
    service.openProject(current)
    expect(service.listFiles()).toEqual([main, image, unknown])
    expect(service.listFiles()[0]).toBe(main)
    expect(current.contents.children).toHaveLength(3)
    expect(storage.readFile).not.toHaveBeenCalled()
    expect(storage.writeFile).not.toHaveBeenCalled()
  })

  it('lists only the currently selected project and returns no files when closed', () => {
    const { service } = setup()
    expect(service.listFiles()).toEqual([])
    const first = project('/first')
    first.contents.children = [
      { name: 'main.kcl', path: '/first/main.kcl', children: null },
    ]
    service.openProject(first)
    const firstFiles = service.listFiles()
    service.openProject(project('/second'))
    expect(service.listFiles()).toEqual([])
    expect(firstFiles).toEqual(first.contents.children)
    service.openProject(first)
    service.closeProject()
    expect(service.listFiles()).toEqual([])
  })

  it('retains an opening until both selection and the last owner leave it', () => {
    const { service } = setup()
    const first = service.openProject(project('/first'))
    const releaseFirst = service.retain(first)
    const releaseSecond = service.retain(first)
    if (releaseFirst instanceof Error) throw releaseFirst
    if (releaseSecond instanceof Error) throw releaseSecond

    service.openProject(project('/second'))
    releaseFirst()
    releaseFirst()
    expect(first.signal.aborted).toBe(false)
    expect(service.openProject(project('/first'), { reuse: true })).toBe(first)
    releaseSecond()
    expect(first.signal.aborted).toBe(false)

    service.suspend()
    expect(first.signal.aborted).toBe(true)
    expect(service.currentSession.peek()).toBeUndefined()
    expect(service.openProject(project('/first'))).not.toBe(first)
    service.closeProject()
  })

  it('resumes only a retained opening and never substitutes a later opening at the same path', () => {
    const { service } = setup()
    const source = { type: 'local' as const, path: '/part' }
    const original = service.openProject(project(source.path))
    const release = service.retain(original)
    if (release instanceof Error) throw release
    service.suspend()
    expect(service.findRetained(source)).toBe(original)
    expect(service.currentSession.peek()).toBeUndefined()
    release()
    expect(service.findRetained(source)).toBeUndefined()
    const replacement = service.openProject(project(source.path))
    expect(service.resume(original)).toBe(false)
    expect(service.currentSession.peek()).toBe(replacement)
  })

  it('finishes a pending write and records file creation in the retained opening after selection changes', async () => {
    const { storage, service } = setup()
    const first = service.openProject(project('/first'))
    const release = service.retain(first)
    if (release instanceof Error) throw release
    let finish = () => {}
    storage.writeFile.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        })
    )
    const pending = first.files.write('part.kcl', 'first')
    const second = service.openProject(project('/second'))
    finish()
    await pending
    service.applyFileMutation(first, {
      type: 'created',
      path: '/first/part.kcl',
    })
    expect(storage.writeFile).toHaveBeenCalledWith('/first/part.kcl', 'first')
    expect(second.project.peek().contents.children).toEqual([])
    expect(
      first.project.peek().contents.children.map((file) => file.path)
    ).toEqual(['/first/part.kcl'])
    release()
    expect(first.signal.aborted).toBe(true)
    expect(second.signal.aborted).toBe(false)
  })

  it('binds reads and writes to the captured project root', async () => {
    const { storage, service } = setup()
    const first = service.openProject(project('/first'))
    expect(service.currentSession.value).toBe(first)
    expect(service.currentProject.value).toBe(first.project.value)
    await expect(first.files.read('nested/main.kcl')).resolves.toBe('contents')
    await first.files.write('nested/main.kcl', 'first edit')
    expect(storage.readFile).toHaveBeenCalledWith('/first/nested/main.kcl')
    expect(storage.writeFile).toHaveBeenCalledWith(
      '/first/nested/main.kcl',
      'first edit'
    )
    const second = service.openProject(project('/second'))
    await second.files.write('main.kcl', 'second edit')
    await first.files.write('main.kcl', 'first project edit')
    service.closeProject()
    expect(service.currentSession.value).toBeUndefined()
    expect(service.currentProject.value).toBeUndefined()
    await second.files.write('main.kcl', 'second project edit')
    expect(storage.writeFile.mock.calls).toEqual([
      ['/first/nested/main.kcl', 'first edit'],
      ['/second/main.kcl', 'second edit'],
      ['/first/main.kcl', 'first project edit'],
      ['/second/main.kcl', 'second project edit'],
    ])
  })

  it('prevents writes through a read-only opening', async () => {
    const { storage, service } = setup()
    const owner = service.openProject(project('/first', false))
    await expect(owner.files.read('main.kcl')).resolves.toBe('contents')
    await expect(owner.files.write('main.kcl', 'edit')).rejects.toThrow(
      'read-only'
    )
    expect(storage.writeFile).not.toHaveBeenCalled()
  })

  it.each([
    '',
    '..',
    '../other/main.kcl',
    'nested/../../other.kcl',
    '/other/main.kcl',
    'C:\\other\\main.kcl',
    '\\\\server\\share\\main.kcl',
  ])('rejects paths outside the scoped project: %s', async (path) => {
    const { storage, service } = setup()
    const owner = service.openProject(project('/first'))
    await expect(owner.files.readBytes(path)).rejects.toBeInstanceOf(Error)
    await expect(owner.files.read(path)).rejects.toBeInstanceOf(Error)
    await expect(owner.files.write(path, 'edit')).rejects.toBeInstanceOf(Error)
    expect(storage.readFile).not.toHaveBeenCalled()
    expect(storage.writeFile).not.toHaveBeenCalled()
  })

  it('resolves scoped paths and rejects traversal on Windows', async () => {
    platform.value = 'win32'
    const { storage, service } = setup()
    const owner = service.openProject(project('C:\\projects\\first'))
    await owner.files.read('nested/main.kcl')
    expect(storage.readFile).toHaveBeenCalledExactlyOnceWith(
      'C:\\projects\\first\\nested\\main.kcl'
    )
    await expect(
      owner.files.write('..\\second\\main.kcl', 'edit')
    ).rejects.toBeInstanceOf(Error)
    expect(storage.writeFile).not.toHaveBeenCalled()
  })
})

it('gives each opening a lifetime that aborts once on replacement or close', () => {
  const { service } = setup()
  const first = service.openProject(project('/first'))
  const firstClosed = vi.fn()
  first.signal.addEventListener('abort', firstClosed)
  const second = service.openProject(project('/second'))
  expect(first.signal.aborted).toBe(true)
  expect(firstClosed).toHaveBeenCalledOnce()
  expect(second.signal.aborted).toBe(false)
  const secondClosed = vi.fn()
  second.signal.addEventListener('abort', secondClosed)
  service.closeProject()
  service.closeProject()
  expect(second.signal.aborted).toBe(true)
  expect(secondClosed).toHaveBeenCalledOnce()
  expect(firstClosed).toHaveBeenCalledOnce()
})

it('publishes metadata updates only to the captured current opening and preserves storage metadata', () => {
  const { service } = setup()
  const data = project('/project', false)
  data.metadata.defaultFile = 'old.kcl'
  const first = service.openProject(data)
  service.updateMetadata(first, { title: 'Updated', defaultFile: undefined })
  expect(service.currentProject.value?.metadata).toEqual({
    title: 'Updated',
    defaultFile: undefined,
    readWriteAccess: false,
  })
  const second = service.openProject(project('/project'))
  service.updateMetadata(first, { title: 'Stale update' })
  expect(second.project.value.metadata.title).toBe('Project')
  service.closeProject()
  service.updateMetadata(second, { title: 'Closed update' })
  expect(second.project.value.metadata.title).toBe('Project')
})

it('records created and renamed files against the latest in-memory project without reading storage', () => {
  platform.value = 'posix'
  const { storage, service } = setup()
  const owner = service.openProject(project('/project'))
  service.updateMetadata(owner, {
    title: 'Current title',
    defaultFile: 'main.kcl',
  })
  expect(
    service.applyFileMutation(owner, {
      type: 'created',
      path: '/project/new.md',
    })
  ).toBeUndefined()
  expect(service.listFiles().map((file) => file.path)).toEqual([
    '/project/new.md',
  ])
  expect(
    service.applyFileMutation(owner, {
      type: 'renamed',
      source: '/project/new.md',
      destination: '/project/nested/renamed.md',
    })
  ).toBeUndefined()
  expect(service.listFiles().map((file) => file.path)).toEqual([
    '/project/nested/renamed.md',
  ])
  expect(owner.project.peek().metadata).toEqual({
    title: 'Current title',
    readWriteAccess: true,
    defaultFile: 'main.kcl',
  })
  expect(storage.stat).not.toHaveBeenCalled()
  expect(storage.readDirectory).not.toHaveBeenCalled()
  expect(storage.readFile).not.toHaveBeenCalled()
  expect(storage.writeFile).not.toHaveBeenCalled()
})

it('applies a completed mutation to the latest snapshot without discarding unrelated files', () => {
  platform.value = 'posix'
  const { service } = setup()
  const owner = service.openProject(project('/project'))
  const newer = project('/project')
  const remote = {
    name: 'remote.md',
    path: '/project/remote.md',
    children: null,
  }
  newer.contents.children = [remote]
  service.updateProject(owner, newer)
  service.applyFileMutation(owner, { type: 'created', path: '/project/new.md' })
  expect(service.listFiles().map((file) => file.path)).toEqual([
    '/project/remote.md',
    '/project/new.md',
  ])
  expect(service.listFiles()[0]).toBe(remote)
})

it('ignores completed file mutations from replaced or closed openings', () => {
  const { service } = setup()
  const old = service.openProject(project('/project'))
  const current = service.openProject(project('/project'))
  expect(
    service.applyFileMutation(old, {
      type: 'created',
      path: '/project/stale.md',
    })
  ).toBeUndefined()
  expect(service.listFiles()).toEqual([])
  service.closeProject()
  service.applyFileMutation(current, {
    type: 'created',
    path: '/project/closed.md',
  })
  expect(current.project.peek().contents.children).toEqual([])
})

it('rejects a mutation outside the project without changing the snapshot', () => {
  platform.value = 'posix'
  const { service } = setup()
  const owner = service.openProject(project('/project'))
  const before = owner.project.peek()
  expect(
    service.applyFileMutation(owner, { type: 'created', path: '/outside.md' })
  ).toBeInstanceOf(Error)
  expect(owner.project.peek()).toBe(before)
})
