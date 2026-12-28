import { signal } from '@preact/signals-core'
import { createCloudProjectStorageProvider } from '@src/lib/cloudProjects/storage'
import {
  CLOUD_DIRECTORIES_FILE,
  encodeCloudDirectories,
} from '@src/lib/cloudProjects/runtime/directories'
import { readTextFile } from '@src/lib/fileSystem/readTextFile'
import type * as ArchiveModule from '@src/lib/cloudProjects/runtime/archive'
import { parseProjectArchive } from '@src/lib/cloudProjects/runtime/archive'
import { posix } from '@chainner/node-path'
import { createCloudProjectsServices } from '@src/lib/cloudProjects/service'
import { createFileOperationsServices } from '@src/registry/extensions/fileOperations'
import * as api from '@src/lib/cloudProjects/runtime/api'
import nodefs from '@src/lib/fs-zds/nodefs'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import {
  publishCurrentProject,
  publishProjectFiles,
} from '@src/lib/publishing/publication'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

vi.mock('@src/lib/cloudProjects/runtime/api', async (original) => ({
  CloudApiError: (await original<typeof api>()).CloudApiError,
  getRemoteProject: vi.fn(),
  getRemoteProjectVersion: vi.fn(),
  downloadRemoteProjectArchive: vi.fn(),
  updateRemoteProject: vi.fn(),
  createRemoteProject: vi.fn(),
  deleteRemoteProject: vi.fn(),
  listRemoteProjects: vi.fn(),
  getRemoteProjectThumbnailUrl: vi.fn(),
}))
vi.mock('@src/lib/publishing/publication', () => ({
  publishCurrentProject: vi.fn(),
  publishProjectFiles: vi.fn(),
}))
vi.mock('@src/lib/cloudProjects/runtime/archive', async (original) => ({
  ...(await original<typeof ArchiveModule>()),
  parseProjectArchive: vi.fn(async () => [
    { relativePath: 'main.kcl', data: new TextEncoder().encode('original') },
    {
      relativePath: 'project.toml',
      data: new TextEncoder().encode('[project]\ntitle = "Test"'),
    },
  ]),
}))

const remote = {
  id: 'one',
  revision: '1',
  description: '',
  category_ids: [],
  files: [
    { id: 'main-1', relative_path: 'main.kcl', byte_size: 8 },
    { id: 'toml-1', relative_path: 'project.toml', byte_size: 24 },
  ],
}
beforeAll(() =>
  moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
)
const schedulers: { dispose: () => Promise<void> }[] = []
beforeEach(() => {
  vi.mocked(parseProjectArchive).mockResolvedValue([
    { relativePath: 'main.kcl', data: new TextEncoder().encode('original') },
    {
      relativePath: 'project.toml',
      data: new TextEncoder().encode('[project]\ntitle = "Test"'),
    },
  ])
  vi.mocked(api.listRemoteProjects).mockResolvedValue([remote])
  vi.mocked(api.getRemoteProjectThumbnailUrl).mockResolvedValue(
    'data:image/png;base64,dGh1bWI='
  )
  vi.mocked(api.getRemoteProject).mockResolvedValue(remote)
  vi.mocked(api.getRemoteProjectVersion).mockImplementation(
    async (_config, project, revision) => ({ ...project, revision })
  )
  vi.mocked(api.updateRemoteProject).mockResolvedValue({
    ...remote,
    revision: '2',
  })
  vi.mocked(api.downloadRemoteProjectArchive).mockResolvedValue(
    new ArrayBuffer(0)
  )
})
afterEach(async () => {
  await Promise.all(schedulers.splice(0).map((r) => r.dispose()))
  vi.clearAllMocks()
  vi.useRealTimers()
})
const setup = (accountId?: () => string) => {
  const diskWrite = vi.fn()
  const paths = { ...nodefs.impl, ...posix, writeFile: diskWrite }
  const services = createCloudProjectsServices(paths, () => ({
    enabled: true,
    token: 'token',
    accountId: accountId?.(),
  }))
  const files = createFileOperationsServices(paths, undefined, () => [
    services.mount,
    services.versionMount,
  ])
  schedulers.push(services, files)
  const offline = signal(false)
  const storageFor = createCloudProjectStorageProvider(
    services.cloud,
    posix,
    offline
  )
  return {
    offline,
    storageFor,
    storage: { ...services.cloud, operations: files.operations },
    diskWrite,
  }
}

describe('memory cloud storage', () => {
  it('retires mounted versions on account changes even if the account signs back in', async () => {
    const account = signal('alice')
    const { storage } = setup(() => account.value)
    vi.mocked(parseProjectArchive).mockResolvedValueOnce([
      { relativePath: 'main.kcl', data: new TextEncoder().encode('private') },
    ])
    const saved = await storage.versions.open(
      'one',
      'previous',
      new AbortController().signal
    )
    if (saved === 'current') throw new Error('Expected a saved version')
    account.value = 'bob'
    account.value = 'alice'
    expect(saved.signal.aborted).toBe(true)
    expect(await storage.operations.exists(saved.path)).toBe(false)
  })

  it('mounts the requested version read-only without replacing the live project', async () => {
    const { storage, diskWrite } = setup()
    const live = await storage.openProject('one')
    vi.mocked(parseProjectArchive).mockResolvedValueOnce([
      {
        relativePath: 'parts/main.kcl',
        data: new TextEncoder().encode('saved'),
      },
      {
        relativePath: CLOUD_DIRECTORIES_FILE,
        data: encodeCloudDirectories(['empty']),
      },
    ])
    const signal = new AbortController().signal
    const saved = await storage.versions.open('one', 'previous', signal)
    if (saved === 'current') throw new Error('Expected a saved version')
    expect(api.downloadRemoteProjectArchive).toHaveBeenLastCalledWith(
      expect.anything(),
      'one',
      'previous',
      undefined,
      expect.any(AbortSignal)
    )
    const file = posix.join(saved.path, 'parts/main.kcl')
    const { operations } = storage
    expect(await operations.canReadWrite(saved.path)).toBe(false)
    expect(
      await operations.readDirectory(posix.join(saved.path, 'empty'))
    ).toEqual([])
    await expect(operations.writeFile(file, 'modified')).rejects.toThrow()
    await expect(operations.remove(file)).rejects.toThrow()
    expect(await readTextFile(operations, file)).toBe('saved')
    saved.release()
    expect(await operations.exists(file)).toBe(false)
    expect(await readTextFile(operations, posix.join(live, 'main.kcl'))).toBe(
      'original'
    )
    expect(api.updateRemoteProject).not.toHaveBeenCalled()
    expect(diskWrite).not.toHaveBeenCalled()
  })

  it('refreshes the mounted model from the current cloud revision without uploading it', async () => {
    const { storage, storageFor } = setup()
    const root = await storage.openProject('one')
    const binding = storageFor(root)
    if (!binding) throw new Error('Missing project storage')
    vi.mocked(api.getRemoteProject).mockResolvedValue({
      ...remote,
      revision: '3',
      files: [{ id: 'main-3', relative_path: 'main.kcl', byte_size: 7 }],
    })
    vi.mocked(parseProjectArchive).mockResolvedValueOnce([
      { relativePath: 'main.kcl', data: new TextEncoder().encode('compact') },
    ])
    expect(await binding.refresh(() => true)).toMatchObject({ refreshed: true })
    expect(storage.projects.peek()[0].revision).toBe('3')
    expect(await storage.readFile(posix.join(root, 'main.kcl'), 'utf8')).toBe(
      'compact'
    )
    expect(api.updateRemoteProject).not.toHaveBeenCalled()
  })

  it('keeps all content off disk and resolves writes after cloud acknowledgement', async () => {
    const { storage, diskWrite } = setup()
    const root = await storage.openProject('one')
    const gate = Promise.withResolvers<typeof remote>()
    vi.mocked(api.updateRemoteProject).mockReturnValueOnce(gate.promise)
    let finished = false
    const write = storage.operations
      .writeFile(posix.join(root, 'main.kcl'), 'changed')
      .then(() => {
        finished = true
      })
    await vi.waitFor(() =>
      expect(api.updateRemoteProject).toHaveBeenCalledOnce()
    )
    vi.useFakeTimers()
    await vi.advanceTimersByTimeAsync(7_000)
    expect(finished).toBe(false)
    expect(storage.saves.value.get('one')?.state).toBe('saving')
    expect(
      await readTextFile(storage.operations, posix.join(root, 'main.kcl'))
    ).toBe('changed')
    gate.resolve({ ...remote, revision: '2' })
    await write
    expect(storage.saves.value.get('one')?.state).toBe('saved')
    expect(diskWrite).not.toHaveBeenCalled()
    expect(api.updateRemoteProject).toHaveBeenCalledWith(
      expect.objectContaining({ expectedRevision: '1' })
    )
  })

  it.each(['file lock', 'directory membership', 'directory creation'] as const)(
    'cancels stale mutations waiting for %s after cloud reconciliation',
    async (kind) => {
      const { storage } = setup()
      const root = await storage.openProject('one')
      const file = posix.join(root, 'main.kcl')
      const gate = Promise.withResolvers<typeof remote>()
      vi.mocked(api.updateRemoteProject).mockReturnValueOnce(gate.promise)
      const first = storage.operations.writeFile(
        kind === 'file lock' ? file : posix.join(root, 'new.kcl'),
        'first edit'
      )
      await vi.waitFor(() =>
        expect(api.updateRemoteProject).toHaveBeenCalledOnce()
      )
      const second =
        kind === 'directory creation'
          ? storage.operations.createDirectory(
              posix.join(root, 'new-directory')
            )
          : storage.operations.writeFile(
              kind === 'file lock' ? file : posix.join(root, 'another.kcl'),
              'stale queued edit'
            )
      const canceled = expect(second).rejects.toMatchObject({
        operation: 'validate-mutation',
        cause: expect.objectContaining({
          message: 'Cloud snapshot changed; queued operation canceled.',
        }),
      })
      await vi.waitFor(async () =>
        expect(await storage.operations.pending()).toBeGreaterThanOrEqual(3)
      )
      vi.mocked(api.getRemoteProject).mockResolvedValue({
        ...remote,
        revision: '3',
      })
      vi.mocked(parseProjectArchive).mockResolvedValue([
        {
          relativePath: 'main.kcl',
          data: new TextEncoder().encode('cloud truth'),
        },
      ])
      gate.reject(new api.CloudApiError(409, 'Revision changed'))
      await first
      await canceled
      expect(await readTextFile(storage.operations, file)).toBe('cloud truth')
      expect(api.updateRemoteProject).toHaveBeenCalledOnce()
      expect(storage.saves.value.get('one')?.state).toBe('saved')
      await storage.operations.writeFile(file, 'fresh edit')
      expect(api.updateRemoteProject).toHaveBeenLastCalledWith(
        expect.objectContaining({ expectedRevision: '3' })
      )
    }
  )

  it('keeps the save state on a local name collision', async () => {
    const { storage } = setup()
    const root = await storage.openProject('one')
    const file = posix.join(root, 'main.kcl')
    const other = posix.join(root, 'other.kcl')
    await storage.operations.createFile(other, 'other')
    const saved = storage.saves.value.get('one')
    vi.mocked(api.updateRemoteProject).mockClear()

    await expect(storage.operations.rename(file, other)).rejects.toMatchObject({
      _tag: 'FileAlreadyExists',
    })
    expect(storage.saves.value.get('one')).toEqual(saved)
    expect(api.updateRemoteProject).not.toHaveBeenCalled()
    expect(await readTextFile(storage.operations, file)).toBe('original')
    expect(await readTextFile(storage.operations, other)).toBe('other')
  })

  it('retains failed edits in memory and retries with the acknowledged revision', async () => {
    const { storage } = setup()
    const root = await storage.openProject('one')
    vi.mocked(api.updateRemoteProject).mockRejectedValueOnce(
      new Error('Conflict')
    )
    await expect(
      storage.operations.writeFile(posix.join(root, 'main.kcl'), 'unsaved')
    ).rejects.toMatchObject({
      cause: expect.objectContaining({ message: 'Conflict' }),
    })
    const failed = storage.saves.value.get('one')
    expect(failed?.state).toBe('failed')
    await expect(
      storage.operations.createFile(posix.join(root, 'main.kcl'), 'other')
    ).rejects.toMatchObject({ _tag: 'FileAlreadyExists' })
    expect(storage.saves.value.get('one')).toBe(failed)
    expect(
      await readTextFile(storage.operations, posix.join(root, 'main.kcl'))
    ).toBe('unsaved')
    await storage.retry('one')
    expect(api.updateRemoteProject).toHaveBeenLastCalledWith(
      expect.objectContaining({ expectedRevision: '1' })
    )
  })

  it('commits a bulk mutation once and sends exact deletion intent', async () => {
    const { storage } = setup()
    const root = await storage.openProject('one')
    await storage.batch(root, async (operations) => {
      await operations.writeFile(
        posix.join(root, 'new.bin'),
        new Uint8Array([0, 255])
      )
      await operations.remove(posix.join(root, 'main.kcl'))
    })
    expect(
      await storage.operations.readFile(posix.join(root, 'new.bin'))
    ).toEqual(new Uint8Array([0, 255]))
    expect(await storage.operations.exists(posix.join(root, 'main.kcl'))).toBe(
      false
    )
    expect(api.updateRemoteProject).toHaveBeenCalledOnce()
    expect(api.updateRemoteProject).toHaveBeenCalledWith(
      expect.objectContaining({ deletedPaths: ['main.kcl'] })
    )
  })

  it.each(['file', 'directory'])(
    'deletes a cloud %s against the parent project revision without writing a local archive',
    async (kind) => {
      vi.mocked(parseProjectArchive).mockResolvedValueOnce([
        { relativePath: 'main.kcl', data: new TextEncoder().encode('main') },
        {
          relativePath: 'parts/handle.kcl',
          data: new TextEncoder().encode('handle'),
        },
        {
          relativePath: 'parts/nested/note.md',
          data: new TextEncoder().encode('note'),
        },
      ])
      const { storage, diskWrite } = setup()
      const root = await storage.openProject('one')
      const deletedPaths =
        kind === 'file'
          ? ['parts/handle.kcl']
          : ['parts/handle.kcl', 'parts/nested/note.md']
      const target = posix.join(
        root,
        kind === 'file' ? 'parts/handle.kcl' : 'parts'
      )

      await storage.operations.remove(target)

      expect(api.updateRemoteProject).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          expectedRevision: '1',
          deletedPaths,
          files: expect.not.arrayContaining([
            expect.objectContaining({ relativePath: 'parts/handle.kcl' }),
          ]),
        })
      )
      expect(await storage.operations.exists(target)).toBe(false)
      expect(
        await readTextFile(storage.operations, posix.join(root, 'main.kcl'))
      ).toBe('main')
      expect(diskWrite).not.toHaveBeenCalled()
    }
  )

  it('serializes saves against the latest acknowledged revision', async () => {
    const { storage } = setup()
    const root = await storage.openProject('one')
    const gate = Promise.withResolvers<typeof remote>()
    vi.mocked(api.updateRemoteProject).mockReturnValueOnce(gate.promise)
    const first = storage.operations.writeFile(
      posix.join(root, 'main.kcl'),
      'first'
    )
    await vi.waitFor(() =>
      expect(api.updateRemoteProject).toHaveBeenCalledOnce()
    )
    const second = storage.operations.writeFile(
      posix.join(root, 'main.kcl'),
      'second'
    )
    vi.useFakeTimers()
    await vi.advanceTimersByTimeAsync(7_000)
    expect(api.updateRemoteProject).toHaveBeenCalledOnce()
    expect(storage.saves.value.get('one')?.state).toBe('saving')
    gate.resolve({ ...remote, revision: '2' })
    await Promise.all([first, second])
    expect(
      await readTextFile(storage.operations, posix.join(root, 'main.kcl'))
    ).toBe('second')
    expect(
      vi
        .mocked(api.updateRemoteProject)
        .mock.calls.map(([input]) => input.expectedRevision)
    ).toEqual(['1', '2'])
  })
  it('does not expose a project response received after switching accounts', async () => {
    let accountId = 'first'
    const { storage } = setup(() => accountId)
    const gate = Promise.withResolvers<typeof remote>()
    vi.mocked(api.getRemoteProject).mockReturnValueOnce(gate.promise)
    const opening = storage.openProject('one')
    await vi.waitFor(() => expect(api.getRemoteProject).toHaveBeenCalledOnce())
    accountId = 'second'
    vi.useFakeTimers()
    await vi.advanceTimersByTimeAsync(7_000)
    expect(storage.projects.value).toEqual([])
    gate.resolve(remote)
    await expect(opening).rejects.toThrow('Cloud account changed')
    expect(await storage.operations.exists(storage.pathFor('one'))).toBe(false)
    expect(storage.projects.value).toEqual([])
  })

  it('rejects archive traversal before hydrating any files', async () => {
    const { storage } = setup()
    vi.mocked(parseProjectArchive).mockResolvedValueOnce([
      { relativePath: 'main.kcl', data: new Uint8Array([1]) },
      { relativePath: '../outside.kcl', data: new Uint8Array([2]) },
    ])
    await expect(storage.openProject('one')).rejects.toThrow(
      'outside its project'
    )
    expect(await storage.operations.exists(storage.pathFor('one'))).toBe(false)
  })
  it('moves a file with one save and does not retry filesystem work after a rejected acknowledgement', async () => {
    const { storage } = setup()
    const root = await storage.openProject('one')
    const source = posix.join(root, 'main.kcl')
    const destination = posix.join(root, 'nested', 'renamed.kcl')
    vi.mocked(api.updateRemoteProject).mockRejectedValueOnce(
      new Error('Revision conflict')
    )
    await expect(storage.operations.move(source, destination)).rejects.toThrow(
      'Revision conflict'
    )
    expect(api.updateRemoteProject).toHaveBeenCalledOnce()
    expect(api.updateRemoteProject).toHaveBeenCalledWith(
      expect.objectContaining({ deletedPaths: ['main.kcl'] })
    )
    expect(await storage.operations.exists(source)).toBe(false)
    expect(await readTextFile(storage.operations, destination)).toBe('original')
    expect(storage.saves.value.get('one')?.state).toBe('failed')
  })

  it('publishes a serialized memory snapshot without deadlocking a queued edit', async () => {
    const { storage } = setup()
    const root = await storage.openProject('one')
    const started = Promise.withResolvers<undefined>()
    const gate = Promise.withResolvers<undefined>()
    vi.mocked(publishCurrentProject).mockImplementationOnce(async (args) => {
      expect(args.expectedRevision).toBe('1')
      expect(args.deletedPaths).toEqual([])
      started.resolve(undefined)
      await gate.promise
      expect(await args.fileOperations.readDirectory(root)).toEqual([
        'main.kcl',
        'project.toml',
      ])
      expect(
        await readTextFile(args.fileOperations, posix.join(root, 'main.kcl'))
      ).toBe('original')
      return { remoteProjectId: 'one' }
    })
    const publication = storage.publishCurrentProject({
      fileOperations: storage.operations,
      token: 'token',
      remoteProjectId: 'one',
      project: undefined,
      currentFilePath: posix.join(root, 'main.kcl'),
      currentFileContents: 'original',
      wasmInstance: {} as ModuleType,
      submission: { title: 'Published', description: '', categoryIds: [] },
    })
    await started.promise
    let written = false
    const write = storage.operations
      .writeFile(posix.join(root, 'main.kcl'), 'after publication')
      .then(() => {
        written = true
      })
    vi.useFakeTimers()
    await vi.advanceTimersByTimeAsync(7_000)
    expect(written).toBe(false)
    vi.mocked(api.getRemoteProject).mockResolvedValueOnce({
      ...remote,
      revision: '3',
    })
    gate.resolve(undefined)
    await Promise.all([publication, write])
    expect(
      new TextDecoder().decode(
        await storage.operations.readFile(posix.join(root, 'main.kcl'))
      )
    ).toBe('after publication')
    expect(api.updateRemoteProject).toHaveBeenLastCalledWith(
      expect.objectContaining({ expectedRevision: '3' })
    )
  })

  it('loads thumbnails only for visible cards and shares requests between watchers', async () => {
    const { storage, diskWrite } = setup()
    await storage.listProjects()
    expect(api.getRemoteProjectThumbnailUrl).not.toHaveBeenCalled()
    const gate = Promise.withResolvers<string>()
    vi.mocked(api.getRemoteProjectThumbnailUrl).mockReturnValueOnce(
      gate.promise
    )
    const stopFirst = storage.watchThumbnail('one')
    const stopSecond = storage.watchThumbnail('one')
    expect(api.getRemoteProjectThumbnailUrl).toHaveBeenCalledOnce()
    stopFirst()
    gate.resolve('data:image/png;base64,Zmlyc3Q=')
    await vi.waitFor(() =>
      expect(storage.thumbnails.value.get('one')).toBe(
        'data:image/png;base64,Zmlyc3Q='
      )
    )
    stopSecond()
    const stopThird = storage.watchThumbnail('one')
    expect(api.getRemoteProjectThumbnailUrl).toHaveBeenCalledOnce()
    stopThird()
    expect(diskWrite).not.toHaveBeenCalled()
  })

  it.each([false, true])(
    'does not retry a missing thumbnail on scroll (completed offscreen: %s)',
    async (offscreen) => {
      const { storage } = setup()
      await storage.listProjects()
      // The API turns a thumbnail 404 into undefined.
      const gate = Promise.withResolvers<string | undefined>()
      vi.mocked(api.getRemoteProjectThumbnailUrl).mockReturnValueOnce(
        gate.promise
      )
      const stop = storage.watchThumbnail('one')
      if (offscreen) stop()
      gate.resolve(undefined)
      await gate.promise
      await Promise.resolve()
      await Promise.resolve()
      stop()
      await storage.listProjects()
      const stopAgain = storage.watchThumbnail('one')
      expect(api.getRemoteProjectThumbnailUrl).toHaveBeenCalledOnce()
      expect(storage.thumbnails.value.has('one')).toBe(false)

      vi.mocked(api.listRemoteProjects).mockResolvedValueOnce([
        { ...remote, revision: '2' },
      ])
      await storage.listProjects()
      await vi.waitFor(() =>
        expect(storage.thumbnails.value.get('one')).toBe(
          'data:image/png;base64,dGh1bWI='
        )
      )
      expect(api.getRemoteProjectThumbnailUrl).toHaveBeenCalledTimes(2)
      stopAgain()
    }
  )

  it('refreshes a visible thumbnail when project metadata changes and ignores an older result', async () => {
    const { storage } = setup()
    await storage.listProjects()
    const old = Promise.withResolvers<string>()
    vi.mocked(api.getRemoteProjectThumbnailUrl).mockReturnValueOnce(old.promise)
    const stop = storage.watchThumbnail('one')
    vi.mocked(api.listRemoteProjects).mockResolvedValueOnce([
      { ...remote, revision: '2' },
    ])
    await storage.listProjects()
    await vi.waitFor(() =>
      expect(storage.thumbnails.value.get('one')).toBe(
        'data:image/png;base64,dGh1bWI='
      )
    )
    vi.useFakeTimers()
    await vi.advanceTimersByTimeAsync(7_000)
    expect(storage.thumbnails.value.get('one')).toBe(
      'data:image/png;base64,dGh1bWI='
    )
    old.resolve('old-thumbnail')
    await old.promise
    await Promise.resolve()
    expect(storage.thumbnails.value.get('one')).toBe(
      'data:image/png;base64,dGh1bWI='
    )
    expect(api.getRemoteProjectThumbnailUrl).toHaveBeenCalledTimes(2)
    stop()
  })

  it('does not publish thumbnail results for an account that has signed out', async () => {
    let accountId = 'first'
    const { storage } = setup(() => accountId)
    await storage.listProjects()
    const gate = Promise.withResolvers<string>()
    vi.mocked(api.getRemoteProjectThumbnailUrl).mockReturnValueOnce(
      gate.promise
    )
    const stop = storage.watchThumbnail('one')
    accountId = 'second'
    vi.useFakeTimers()
    await vi.advanceTimersByTimeAsync(7_000)
    expect(storage.thumbnails.value.size).toBe(0)
    gate.resolve('private-thumbnail')
    await gate.promise
    await Promise.resolve()
    expect(storage.thumbnails.value.size).toBe(0)
    stop()
  })
  it('refreshes additions, binary contents, and deletions without uploading or touching disk', async () => {
    const { storage, diskWrite } = setup()
    const root = await storage.openProject('one')
    const changes = vi.fn()
    storage.subscribe(changes)
    vi.mocked(api.getRemoteProject).mockResolvedValue({
      ...remote,
      revision: '3',
      files: [
        { id: 'new-3', relative_path: 'nested/new.bin', byte_size: 2 },
        { id: 'toml-3', relative_path: 'project.toml', byte_size: 7 },
      ],
    })
    vi.mocked(parseProjectArchive).mockResolvedValueOnce([
      { relativePath: 'nested/new.bin', data: new Uint8Array([0, 255]) },
      {
        relativePath: 'project.toml',
        data: new TextEncoder().encode('updated'),
      },
    ])
    await storage.refreshProject('one')
    expect(await storage.operations.exists(posix.join(root, 'main.kcl'))).toBe(
      false
    )
    expect(
      await storage.operations.readFile(posix.join(root, 'nested/new.bin'))
    ).toEqual(new Uint8Array([0, 255]))
    expect(changes).toHaveBeenCalledWith(
      expect.arrayContaining([
        { path: posix.join(root, 'main.kcl'), eventType: 'unlink' },
        { path: posix.join(root, 'nested/new.bin'), eventType: 'add' },
      ])
    )
    expect(api.updateRemoteProject).not.toHaveBeenCalled()
    expect(diskWrite).not.toHaveBeenCalled()
    await storage.operations.writeFile(posix.join(root, 'project.toml'), 'next')
    expect(api.updateRemoteProject).toHaveBeenCalledWith(
      expect.objectContaining({ expectedRevision: '3' })
    )
  })

  it('preserves failed local edits rather than refreshing over them', async () => {
    const { storage } = setup()
    const root = await storage.openProject('one')
    vi.mocked(api.updateRemoteProject).mockRejectedValueOnce(
      new Error('Conflict')
    )
    await expect(
      storage.operations.writeFile(posix.join(root, 'main.kcl'), 'unsaved')
    ).rejects.toMatchObject({
      cause: expect.objectContaining({ message: 'Conflict' }),
    })
    vi.mocked(api.downloadRemoteProjectArchive).mockClear()
    await expect(storage.refreshProject('one')).rejects.toThrow(
      'preserve unsaved changes'
    )
    expect(
      await readTextFile(storage.operations, posix.join(root, 'main.kcl'))
    ).toBe('unsaved')
    expect(api.downloadRemoteProjectArchive).not.toHaveBeenCalled()
    expect(storage.saves.value.get('one')?.state).toBe('failed')
  })

  it('keeps the entire previous snapshot when download validation fails', async () => {
    const { storage } = setup()
    const root = await storage.openProject('one')
    vi.mocked(api.getRemoteProject).mockResolvedValueOnce({
      ...remote,
      revision: '2',
      files: [{ id: 'main-2', relative_path: 'main.kcl', byte_size: 1 }],
    })
    vi.mocked(parseProjectArchive).mockResolvedValueOnce([
      { relativePath: 'main.kcl', data: new Uint8Array([1]) },
      { relativePath: '../escape.kcl', data: new Uint8Array([2]) },
    ])
    await expect(storage.refreshProject('one')).rejects.toThrow(
      'does not match the selected version files'
    )
    expect(
      await readTextFile(storage.operations, posix.join(root, 'main.kcl'))
    ).toBe('original')
    expect(storage.saves.value.get('one')?.state).toBe('saved')
  })

  it('discards a fetched snapshot after its session is replaced', async () => {
    const { storage } = setup()
    const root = await storage.openProject('one')
    vi.mocked(api.getRemoteProject).mockResolvedValueOnce({
      ...remote,
      revision: '2',
    })
    const gate = Promise.withResolvers<ArrayBuffer>()
    vi.mocked(api.downloadRemoteProjectArchive).mockReturnValueOnce(
      gate.promise
    )
    let current = true
    const refresh = storage.refreshProject('one', () => current)
    await vi.waitFor(() =>
      expect(api.downloadRemoteProjectArchive).toHaveBeenCalledTimes(2)
    )
    current = false
    vi.useFakeTimers()
    await vi.advanceTimersByTimeAsync(7_000)
    expect(storage.projects.value[0].revision).toBe('1')
    expect(
      await readTextFile(storage.operations, posix.join(root, 'main.kcl'))
    ).toBe('original')
    gate.resolve(new ArrayBuffer(0))
    await refresh
    expect(
      await readTextFile(storage.operations, posix.join(root, 'main.kcl'))
    ).toBe('original')
    expect(storage.projects.value[0].revision).toBe('1')
  })

  it('uses the refreshed mutation revision for the next save', async () => {
    const { storage } = setup()
    const root = await storage.openProject('one')
    vi.mocked(api.getRemoteProject).mockClear()
    await storage.refreshProject('one', () => true, 'latest-mutation')
    expect(api.getRemoteProject).not.toHaveBeenCalled()
    expect(storage.projects.value[0].revision).toBe('latest-mutation')
    await storage.operations.writeFile(
      posix.join(root, 'main.kcl'),
      'next edit'
    )
    expect(api.updateRemoteProject).toHaveBeenCalledWith(
      expect.objectContaining({ expectedRevision: 'latest-mutation' })
    )
  })

  it('accepts each incoming revision without rechecking or retrying the download', async () => {
    const { storage } = setup()
    await storage.openProject('one')
    vi.mocked(api.getRemoteProject).mockClear()
    vi.mocked(api.downloadRemoteProjectArchive).mockClear()
    vi.mocked(api.getRemoteProject)
      .mockResolvedValueOnce({ ...remote, revision: '2' })
      .mockResolvedValue({ ...remote, revision: '3' })
    await storage.refreshProject('one')
    expect(storage.projects.value[0].revision).toBe('2')
    expect(api.getRemoteProject).toHaveBeenCalledTimes(1)
    expect(api.downloadRemoteProjectArchive).toHaveBeenCalledTimes(1)
    await storage.refreshProject('one')
    expect(storage.projects.value[0].revision).toBe('3')
    expect(api.getRemoteProject).toHaveBeenCalledTimes(2)
    expect(api.downloadRemoteProjectArchive).toHaveBeenCalledTimes(2)
  })
})

it('reports offline write policy only for paths belonging to cloud storage', async () => {
  const { storage, storageFor, offline } = setup()
  const root = await storage.openProject('one')
  const project = storageFor(root)!
  expect(storageFor(`${root}/parts/main.kcl`)).toBe(project)
  expect(storageFor(`${storage.root}-copy/one`)).toBeUndefined()
  expect(storageFor('/local/main.kcl')).toBeUndefined()
  expect(project.writeAvailability.value).toEqual({ writable: true })
  offline.value = true
  expect(project.writeAvailability.value).toEqual({
    writable: false,
    reason: 'Offline. Cloud project is view-only.',
  })
  offline.value = false
  expect(project.writeAvailability.value).toEqual({ writable: true })
})

it('reports a read-only cloud project through its storage handle', async () => {
  const { storage, storageFor } = setup()
  vi.mocked(api.getRemoteProject).mockResolvedValue({
    ...remote,
    access: {
      can_edit: false,
      can_delete: false,
      can_manage_organization: false,
      scope: 'organization',
    },
  })
  const root = await storage.openProject('one')
  const project = storageFor(root)!
  expect(project.writeAvailability.value).toEqual({
    writable: false,
    reason: 'View-only project.',
  })
})

it('watches only the captured subtree and stops delivering changes after disposal', async () => {
  const { storage, storageFor } = setup()
  const root = await storage.openProject('one')
  const project = storageFor(root)!
  await storage.operations.createDirectory(`${root}/parts`)
  const changes: string[] = []
  const stop = project.watch(`${root}/parts`, 'watch', (_type, path) => {
    changes.push(path)
  })
  await storage.operations.writeFile(`${root}/other.kcl`, 'outside')
  await storage.operations.writeFile(`${root}/parts/main.kcl`, 'inside')
  expect(changes).toEqual([`${root}/parts/main.kcl`])
  stop()
  await storage.operations.writeFile(`${root}/parts/main.kcl`, 'later')
  expect(changes).toEqual([`${root}/parts/main.kcl`])
})

it('does not create a project under an account selected during initialization', async () => {
  let account = 'original'
  const { storage } = setup(() => account)
  const pending = storage.createProject('Published', [
    { relativePath: 'main.kcl', data: new TextEncoder().encode('width = 2') },
  ])
  account = 'replacement'
  await expect(pending).rejects.toThrow('Cloud account changed during creation')
  expect(api.createRemoteProject).not.toHaveBeenCalled()
})

it.each([
  { uploaded: true as const, published: { remoteProjectId: 'one' } },
  { uploaded: true as const, published: false as const },
])(
  'uses the uploaded revision for a queued edit when the publication result is $published',
  async (result) => {
    const { storage } = setup()
    const root = await storage.openProject('one')
    await storage.renameProject('one', 'Published')
    const started = Promise.withResolvers<undefined>()
    const gate = Promise.withResolvers<undefined>()
    vi.mocked(publishProjectFiles).mockImplementationOnce(async (args) => {
      expect(args.expectedRevision).toBe('2')
      expect(args.remoteProjectId).toBe('one')
      expect(args.deletedPaths).toEqual([])
      started.resolve(undefined)
      await gate.promise
      expect(
        new TextDecoder().decode(
          args.files.find((file) => file.relativePath === 'main.kcl')?.data
        )
      ).toBe('original')
      return result
    })
    const publication = storage.publishProject({
      projectId: 'one',
      token: 'token',
      submission: {
        title: 'Published',
        description: '',
        categoryIds: ['hardware'],
      },
      validate: async () => undefined,
    })
    await started.promise
    let written = false
    const write = storage.operations
      .writeFile(posix.join(root, 'main.kcl'), 'later edit')
      .then(() => {
        written = true
      })
    vi.useFakeTimers()
    await vi.advanceTimersByTimeAsync(7_000)
    expect(written).toBe(false)
    vi.mocked(api.getRemoteProject).mockResolvedValueOnce({
      ...remote,
      revision: '3',
    })
    gate.resolve(undefined)
    await expect(publication).resolves.toEqual(result.published)
    await write
    expect(
      await readTextFile(storage.operations, posix.join(root, 'main.kcl'))
    ).toBe('later edit')
    expect(api.updateRemoteProject).toHaveBeenLastCalledWith(
      expect.objectContaining({ expectedRevision: '3' })
    )
  }
)

it('does not publish an invalid or retitled snapshot', async () => {
  const { storage } = setup()
  await storage.openProject('one')
  await storage.renameProject('one', 'Published')
  const failure = new Error('Invalid KCL')
  const args = {
    projectId: 'one',
    token: 'token',
    submission: { title: 'Published', description: '', categoryIds: [] },
    validate: async () => failure,
  }
  await expect(storage.publishProject(args)).resolves.toBe(failure)
  await expect(
    storage.publishProject({
      ...args,
      submission: { ...args.submission, title: 'Other title' },
      validate: async () => undefined,
    })
  ).resolves.toBeInstanceOf(Error)
  expect(publishProjectFiles).not.toHaveBeenCalled()
})
