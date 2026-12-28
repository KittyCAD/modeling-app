import { posix } from '@chainner/node-path'
import { createFileOperationsScheduler } from '@src/lib/fileSystem/scheduler'
import { createMemoryFileSystem } from '@src/lib/fs-zds/memory'
import noopfs from '@src/lib/fs-zds/noopfs'
import { readProjectsFromProjectDirectory } from '@src/lib/projectLibraries/directoryScanner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@src/lib/fs-zds', () => ({ default: posix }))
let memory: ReturnType<typeof createMemoryFileSystem>
let scheduler: ReturnType<typeof createFileOperationsScheduler>
beforeEach(async () => {
  memory = createMemoryFileSystem({ ...noopfs.impl, ...posix })
  await memory.mkdir('/projects', { recursive: true })
  scheduler = createFileOperationsScheduler(memory)
})
afterEach(async () => {
  await scheduler.dispose()
})

describe('directory project scanner', () => {
  it('reports the first project while later project metadata is still loading', async () => {
    await memory.mkdir('/projects/first')
    await memory.mkdir('/projects/second')
    for (const name of ['first', 'second']) {
      await memory.writeFile(`/projects/${name}/project.toml`, new Uint8Array())
    }
    const readFile = vi.fn(scheduler.operations.readFile)
    const progress: number[] = []
    const projects = await readProjectsFromProjectDirectory({
      fileOperations: { ...scheduler.operations, readFile },
      projectDirectoryPath: '/projects',
      onProgress: () => progress.push(readFile.mock.calls.length),
    })
    expect(projects).toHaveLength(2)
    for (const project of projects) {
      expect(project.modified).toBe(
        (await scheduler.operations.stat(project.path)).modifiedAt
      )
    }
    expect(progress).toEqual([1, 2])
  })

  it('aggregates permission failures while ignoring projects removed during discovery', async () => {
    for (const name of ['missing', 'blocked-one', 'blocked-two'])
      await memory.mkdir(`/projects/${name}`)
    const failure = Object.assign(new Error('Permission denied'), {
      code: 'EACCES',
    })
    const stat = scheduler.operations.stat
    const onProjectStatFailures = vi.fn()
    const projects = await readProjectsFromProjectDirectory({
      fileOperations: {
        ...scheduler.operations,
        stat: async (path) => {
          if (path === '/projects') return stat(path)
          if (path === '/projects/missing') {
            await memory.rm(path, { recursive: true })
            return stat(path)
          }
          throw failure
        },
      },
      projectDirectoryPath: '/projects',
      onProjectStatFailures,
    })
    expect(projects).toEqual([])
    expect(onProjectStatFailures).toHaveBeenCalledExactlyOnceWith({
      error: failure,
      count: 2,
    })
  })

  it('recognizes root markers without reading project trees or following a configured entrypoint', async () => {
    for (const name of [
      'stale-id',
      'plain',
      'unrelated',
      '.hidden',
      'broken',
    ]) {
      await memory.mkdir(`/projects/${name}/parts/deep`, { recursive: true })
      await memory.writeFile(
        `/projects/${name}/parts/deep/part.kcl`,
        new Uint8Array()
      )
    }
    await memory.writeFile(
      '/projects/stale-id/project.toml',
      new TextEncoder().encode(
        'title = "My Cool Project"\ndefault_file = "parts/deep/part.kcl"'
      )
    )
    await memory.writeFile(
      '/projects/broken/project.toml',
      new TextEncoder().encode('title = [')
    )
    for (const name of ['plain', '.hidden'])
      await memory.writeFile(`/projects/${name}/main.kcl`, new Uint8Array())
    const readDirectory = vi.fn(scheduler.operations.readDirectory)
    const readFile = vi.fn(scheduler.operations.readFile)
    const stat = vi.fn(scheduler.operations.stat)
    const projects = await readProjectsFromProjectDirectory({
      fileOperations: {
        ...scheduler.operations,
        readDirectory,
        readFile,
        stat,
      },
      projectDirectoryPath: '/projects',
    })
    expect(projects.map((p) => p.name).sort()).toEqual([
      'broken',
      'plain',
      'stale-id',
    ])
    expect(projects.find((p) => p.name === 'stale-id')).toMatchObject({
      path: '/projects/stale-id',
      title: 'My Cool Project',
      defaultFile: '/projects/stale-id/parts/deep/part.kcl',
    })
    expect(readDirectory.mock.calls.map(([path]) => path)).toEqual([
      '/projects',
    ])
    expect(readFile.mock.calls.map(([path]) => path).sort()).toEqual([
      '/projects/broken/project.toml',
      '/projects/stale-id/project.toml',
    ])
    expect(stat.mock.calls.some(([path]) => path.includes('/parts'))).toBe(
      false
    )
    expect(await memory.readdir('/projects/stale-id')).toContain('parts')
  })
})
