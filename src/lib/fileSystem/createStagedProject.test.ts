import { posix } from '@chainner/node-path'
import { createStagedProject } from '@src/lib/fileSystem/createStagedProject'
import { createFileOperationsScheduler } from '@src/lib/fileSystem/scheduler'
import { createMemoryFileSystem } from '@src/lib/fs-zds/memory'
import noopfs from '@src/lib/fs-zds/noopfs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('@src/lib/fs-zds', () => ({ default: posix }))

let memory: ReturnType<typeof createMemoryFileSystem>
let scheduler: ReturnType<typeof createFileOperationsScheduler>

beforeEach(async () => {
  memory = createMemoryFileSystem({ ...noopfs.impl, ...posix })
  await memory.mkdir('/projects/source', { recursive: true })
  await memory.writeFile('/projects/source/main.kcl', new Uint8Array([1, 2]))
  scheduler = createFileOperationsScheduler(memory)
})
afterEach(async () => scheduler.dispose())

it('keeps the destination absent until population finishes, then publishes its bytes', async () => {
  const ready = Promise.withResolvers<undefined>()
  const release = Promise.withResolvers<undefined>()
  const creating = createStagedProject(
    scheduler.operations,
    '/projects/copy',
    async (temporary) => {
      await scheduler.operations.copy('/projects/source', temporary)
      ready.resolve(undefined)
      await release.promise
    }
  )
  try {
    await ready.promise
    expect(await scheduler.operations.exists('/projects/copy')).toBe(false)
  } finally {
    release.resolve(undefined)
    await creating
  }
  expect(await memory.readFile('/projects/copy/main.kcl')).toEqual(
    new Uint8Array([1, 2])
  )
  expect(await memory.readdir('/projects')).toEqual(['source', 'copy'])
})

it.each([
  Object.assign(new Error('Path too long'), { code: 'ENAMETOOLONG' }),
  'ENAMETOOLONG',
])(
  'rejects an overlong nested path before publishing the project (%s)',
  async (cause) => {
    const destination = `/projects/${'a'.repeat(100)}`
    const limit = `${destination}/parts/part.kcl`.length
    const write = memory.writeFile
    vi.spyOn(memory, 'writeFile').mockImplementation(async (path, data) => {
      if (path.length > limit) {
        return Promise.reject(cause)
      }
      return write(path, data)
    })
    const create = (name: string) =>
      createStagedProject(
        scheduler.operations,
        destination,
        async (temporary) => {
          await scheduler.operations.createDirectory(`${temporary}/parts`)
          await scheduler.operations.writeFile(
            `${temporary}/parts/${name}`,
            'x = 1'
          )
        }
      )

    await expect(create('parts.kcl')).rejects.toMatchObject({
      cause,
      message: expect.stringContaining('path is too long'),
    })
    expect(await memory.readdir('/projects')).toEqual(['source'])
    await create('part.kcl')
    expect(await memory.readFile(`${destination}/parts/part.kcl`, 'utf8')).toBe(
      'x = 1'
    )
  }
)

it.each(['populate', 'rename'] as const)(
  'cleans up after %s failure without changing the source',
  async (stage) => {
    const failure = new Error('Destination failed')
    const operations =
      stage === 'rename'
        ? {
            ...scheduler.operations,
            rename: vi.fn().mockRejectedValue(failure),
          }
        : scheduler.operations
    await expect(
      createStagedProject(operations, '/projects/copy', async (temporary) => {
        await operations.copy('/projects/source', temporary)
        if (stage === 'populate') return Promise.reject(failure)
      })
    ).rejects.toBe(failure)
    expect(await memory.readdir('/projects')).toEqual(['source'])
    expect(await memory.readFile('/projects/source/main.kcl')).toEqual(
      new Uint8Array([1, 2])
    )
  }
)

it('does not remove a directory it failed to create', async () => {
  const failure = new Error('Creation failed')
  const remove = vi.fn()
  await expect(
    createStagedProject(
      {
        ...scheduler.operations,
        createDirectory: vi.fn().mockRejectedValue(failure),
        remove,
      },
      '/projects/copy',
      vi.fn()
    )
  ).rejects.toBe(failure)
  expect(remove).not.toHaveBeenCalled()
})
