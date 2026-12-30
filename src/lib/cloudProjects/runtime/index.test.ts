import { signal } from '@preact/signals-core'
import fc from 'fast-check'
import { CLOUD_DIRECTORIES_FILE } from '@src/lib/cloudProjects/runtime/directories'
import { readTextFile } from '@src/lib/fileSystem/readTextFile'
import { posix, win32 } from '@chainner/node-path'
import * as api from '@src/lib/cloudProjects/runtime/api'
import { parseProjectArchive } from '@src/lib/cloudProjects/runtime/archive'
import { createCloudProjectRuntime } from '@src/lib/cloudProjects/runtime'
import type { IZooDesignStudioFS } from '@src/lib/fs-zds/interface'
import noopfs from '@src/lib/fs-zds/noopfs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@src/lib/cloudProjects/runtime/api', async (original) => ({
  ...(await original<typeof api>()),
  getRemoteProject: vi.fn(),
  listRemoteProjects: vi.fn(),
  getRemoteProjectVersion: vi.fn(),
  downloadRemoteProjectArchive: vi.fn(),
  downloadRemoteProjectScene: vi.fn(),
  updateRemoteProject: vi.fn(),
  updateRemoteProjectLibrary: vi.fn(),
  transferRemoteProjectToOrganization: vi.fn(),
  transferRemoteProjectToPersonal: vi.fn(),
  createRemoteProject: vi.fn(),
  deleteRemoteProject: vi.fn(),
}))
vi.mock('@src/lib/cloudProjects/runtime/archive', () => ({
  parseProjectArchive: vi.fn(),
}))
const remote = {
  id: 'one',
  revision: '1',
  description: '',
  category_ids: [],
  files: [
    {
      id: 'main-1',
      relative_path: 'main.kcl',
      byte_size: 28,
      sha256: 'main-hash',
    },
  ],
}
const scene = {
  version_id: '1',
  glb_artifact_id: 'model',
  artifact_graph_id: 'graph',
  kcl_lib_version: '0.2.201',
  graph_schema_version: 1,
  filenames: { '0': { type: 'Main' } },
}
const encoder = new TextEncoder()
const remoteSnapshot = (
  revision: string,
  contents = '@settings(kclVersion = 3.0)\n'
) => ({
  ...remote,
  revision,
  files: [
    {
      id: `main-${revision}`,
      relative_path: 'main.kcl',
      byte_size: encoder.encode(contents).length,
      sha256: `hash-${revision}`,
    },
  ],
})
const instances: ReturnType<typeof createCloudProjectRuntime>[] = []
beforeEach(() => {
  vi.mocked(api.getRemoteProject).mockResolvedValue(remote)
  vi.mocked(api.getRemoteProjectVersion).mockImplementation(
    async (_config, project, revision) => ({ ...project, revision })
  )
  vi.mocked(api.downloadRemoteProjectArchive).mockResolvedValue(
    new ArrayBuffer(0)
  )
  vi.mocked(parseProjectArchive).mockResolvedValue([
    {
      relativePath: 'main.kcl',
      data: encoder.encode('@settings(kclVersion = 3.0)\n'),
    },
  ])
  vi.mocked(api.updateRemoteProject).mockResolvedValue({
    ...remote,
    revision: '2',
  })
})
afterEach(async () => {
  await Promise.all(instances.splice(0).map((fs) => fs.detach()))
  vi.resetAllMocks()
  vi.useRealTimers()
})

describe.each([
  { name: 'POSIX', paths: posix },
  { name: 'Windows', paths: win32 },
])('cloud fs-zds with $name paths', ({ paths }) => {
  const setup = (
    accountId = () => 'account',
    savedSceneLibraryVersion?: () => Promise<string | undefined>
  ) => {
    const diskWrite = vi.fn()
    const diskRemove = vi.fn()
    const fs = createCloudProjectRuntime(
      { ...noopfs.impl, ...paths, writeFile: diskWrite, rm: diskRemove },
      () => ({ enabled: true, accountId: accountId() }),
      savedSceneLibraryVersion
    )
    instances.push(fs)
    return { fs, diskWrite, diskRemove }
  }

  it.each(['same account', 'account changed'] as const)(
    'honors Retry-After when reading project settings (%s)',
    async (outcome) => {
      vi.useFakeTimers()
      let account = 'initial-account'
      const { fs } = setup(() => account)
      const contents = '[settings.meta]\ntitle = "Cloud project"\n'
      vi.mocked(api.getRemoteProject).mockResolvedValue({
        ...remote,
        files: [{ ...remote.files[0], relative_path: 'project.toml' }],
      })
      vi.mocked(parseProjectArchive).mockResolvedValue([
        { relativePath: 'project.toml', data: encoder.encode(contents) },
      ])
      vi.mocked(api.downloadRemoteProjectArchive).mockRejectedValueOnce(
        new api.CloudApiError(429, 'Too many requests', { retryAfterMs: 5_000 })
      )

      const settings = fs.readProjectSettings(remote.id)
      void settings.catch(() => undefined)
      await vi.advanceTimersByTimeAsync(4_999)
      expect(api.downloadRemoteProjectArchive).toHaveBeenCalledOnce()
      if (outcome === 'account changed') account = 'another-account'
      await vi.advanceTimersByTimeAsync(1)

      if (outcome === 'account changed') {
        await expect(settings).rejects.toThrow('Cloud account changed')
        expect(api.downloadRemoteProjectArchive).toHaveBeenCalledOnce()
      } else {
        await expect(settings).resolves.toEqual({
          contents,
          revision: remote.revision,
        })
        expect(api.downloadRemoteProjectArchive).toHaveBeenCalledTimes(2)
      }
    }
  )

  it.each(['success', 'failure'] as const)(
    'reports a seven-second project list request through %s and retry',
    async (outcome) => {
      vi.useFakeTimers()
      const { fs } = setup()
      const listing =
        Promise.withResolvers<
          Awaited<ReturnType<typeof api.listRemoteProjects>>
        >()
      vi.mocked(api.listRemoteProjects)
        .mockReturnValueOnce(listing.promise)
        .mockResolvedValue([remote])
      expect(fs.projectsLoading.value).toBe(false)
      const request = fs.listProjects()
      expect(fs.projectsLoading.value).toBe(true)
      await vi.advanceTimersByTimeAsync(7_000)
      expect(fs.projectsLoading.value).toBe(true)
      if (outcome === 'success') {
        listing.resolve([remote])
        await expect(request).resolves.toEqual([remote])
      } else {
        const error = new Error('Listing failed')
        const rejected = expect(request).rejects.toBe(error)
        listing.reject(error)
        await rejected
      }
      expect(fs.projectsLoading.value).toBe(false)
      const retry = fs.listProjects()
      expect(fs.projectsLoading.value).toBe(true)
      await retry
      expect(fs.projectsLoading.value).toBe(false)
    }
  )

  it.each(['loaded', 'failed'] as const)(
    'keeps the newest listing outcome when an older request finishes last (%s)',
    async (outcome) => {
      const { fs } = setup()
      const old =
        Promise.withResolvers<
          Awaited<ReturnType<typeof api.listRemoteProjects>>
        >()
      const next =
        Promise.withResolvers<
          Awaited<ReturnType<typeof api.listRemoteProjects>>
        >()
      vi.mocked(api.listRemoteProjects)
        .mockReturnValueOnce(old.promise)
        .mockReturnValueOnce(next.promise)
      const first = fs.listProjects()
      const second = fs.listProjects()
      if (outcome === 'loaded') {
        next.resolve([remote])
        await second
      } else {
        const rejected = expect(second).rejects.toThrow('Latest listing failed')
        next.reject(new Error('Latest listing failed'))
        await rejected
      }
      expect(fs.projectsLoading.value).toBe(true)
      old.resolve([])
      await first
      expect(fs.projectsLoading.value).toBe(false)
      expect(fs.projectListStatus.value).toBe(outcome)
      expect(fs.projects.value).toEqual(outcome === 'loaded' ? [remote] : [])
    }
  )

  it('keeps known and newly listed projects visible after a failed refresh', async () => {
    const { fs } = setup()
    vi.mocked(api.listRemoteProjects).mockResolvedValueOnce([remote])
    await fs.listProjects()
    const newProject = { ...remote, id: 'new-project' }
    const lastPage = Promise.withResolvers<(typeof remote)[]>()
    vi.mocked(api.listRemoteProjects).mockImplementationOnce((_, options) => {
      options?.onPage?.([newProject])
      return lastPage.promise
    })
    const listing = fs.listProjects()
    const rejected = expect(listing).rejects.toThrow('Last page failed')
    try {
      expect(fs.projects.value).toEqual([remote, newProject])
    } finally {
      lastPage.reject(new Error('Last page failed'))
      await rejected
    }
    expect(fs.projects.value).toEqual([remote, newProject])
    expect(fs.projectListStatus.value).toBe('failed')

    vi.mocked(api.listRemoteProjects).mockResolvedValueOnce([newProject])
    await fs.listProjects()
    expect(fs.projects.value).toEqual([newProject])
  })

  it('finishes discovery when a ready project is opened or deleted', async () => {
    const { fs } = setup()
    const deleted = { ...remote, id: 'deleted-project' }
    const later = { ...remote, id: 'later-project' }
    const opened = { ...remote, revision: '2' }
    const lastPage = Promise.withResolvers<(typeof remote)[]>()
    vi.mocked(api.getRemoteProject).mockResolvedValueOnce(opened)
    vi.mocked(api.deleteRemoteProject).mockResolvedValueOnce(undefined)
    vi.mocked(api.listRemoteProjects).mockImplementationOnce(
      async (_, options) => {
        options?.onPage?.([remote, deleted])
        await lastPage.promise
        options?.onPage?.([later])
        return [remote, deleted, later]
      }
    )
    const listing = fs.listProjects()
    try {
      await fs.openProject(remote.id)
      await fs.deleteProject(deleted.id)
      expect(fs.projects.value).toEqual([opened])
    } finally {
      lastPage.resolve([later])
      await listing
    }
    expect(fs.projects.value).toEqual(expect.arrayContaining([opened, later]))
    expect(fs.projects.value).toHaveLength(2)
  })

  const setupDeletion = async (
    accountId = () => 'account',
    contents = new Uint8Array([0, 255, 42]),
    emptyDirectories: string[] = []
  ) => {
    const files = [
      { relativePath: 'main.kcl', data: encoder.encode('original main') },
      { relativePath: 'parts/deleted.bin', data: new Uint8Array(contents) },
      ...(emptyDirectories.length
        ? [
            {
              relativePath: CLOUD_DIRECTORIES_FILE,
              data: encoder.encode(JSON.stringify(emptyDirectories)),
            },
          ]
        : []),
    ]
    const metadata = files.map((file) => ({
      id: file.relativePath,
      relative_path: file.relativePath,
      byte_size: file.data.length,
      sha256: file.relativePath,
    }))
    const original = { ...remote, files: metadata }
    vi.mocked(api.getRemoteProject).mockResolvedValue(original)
    vi.mocked(api.getRemoteProjectVersion).mockResolvedValue(original)
    vi.mocked(parseProjectArchive).mockResolvedValue(files)
    let revision = 1
    vi.mocked(api.updateRemoteProject).mockImplementation(
      async ({ files }) => ({
        ...remote,
        revision: String(++revision),
        files: files.map((file) => ({
          id: file.relativePath,
          relative_path: file.relativePath,
          byte_size: file.data.length,
          sha256: file.relativePath,
        })),
      })
    )
    const result = setup(accountId)
    const root = await result.fs.openProject('one')
    const path = paths.join(root, 'parts', 'deleted.bin')
    return { ...result, root, path, files }
  }

  it('preserves arbitrary binary contents across deletion, undo, redo, and another undo', async () => {
    await fc.assert(
      fc.asyncProperty(fc.uint8Array({ maxLength: 128 }), async (contents) => {
        const { fs, path } = await setupDeletion(() => 'account', contents)
        const deletion = await fs.deletePathWithRevision(path)
        await fs.restoreDeletedPath(deletion)
        expect(await fs.readFile(path)).toEqual(contents)
        await fs.redoPathDeletion(deletion)
        await expect(fs.readFile(path)).rejects.toMatchObject({
          code: 'ENOENT',
        })
        await fs.restoreDeletedPath(deletion)
        expect(await fs.readFile(path)).toEqual(contents)
      }),
      { numRuns: 30 }
    )
  })

  it('restores directory contents and empty folders without deleting newly added directories on redo', async () => {
    const { fs, root } = await setupDeletion(
      () => 'account',
      new Uint8Array([1]),
      ['parts/empty']
    )
    const deletion = await fs.deletePathWithRevision(paths.join(root, 'parts'))
    await fs.restoreDeletedPath(deletion)
    expect(await fs.readdir(paths.join(root, 'parts'))).toEqual(
      expect.arrayContaining(['empty', 'deleted.bin'])
    )
    await fs.mkdir(paths.join(root, 'parts/new-empty'), { recursive: true })
    await expect(fs.redoPathDeletion(deletion)).rejects.toThrow(
      'restored files have changed'
    )
    await expect(
      fs.stat(paths.join(root, 'parts/new-empty'))
    ).resolves.toBeDefined()
    expect(await fs.readFile(paths.join(root, 'parts/deleted.bin'))).toEqual(
      new Uint8Array([1])
    )
  })

  it('undoes cloud deletion from its saved revision without reverting other edits, and redoes it', async () => {
    const { fs, root, path, diskWrite } = await setupDeletion()
    const deletion = await fs.deletePathWithRevision(path)
    expect(deletion).toEqual({
      projectId: 'one',
      revision: '1',
      relativePath: 'parts/deleted.bin',
      directory: false,
      accountId: 'account',
    })
    await expect(fs.readFile(path)).rejects.toMatchObject({ code: 'ENOENT' })
    await fs.writeFile(paths.join(root, 'main.kcl'), encoder.encode('new main'))
    await fs.restoreDeletedPath(deletion)
    expect(await fs.readFile(path)).toEqual(new Uint8Array([0, 255, 42]))
    expect(await fs.readFile(paths.join(root, 'main.kcl'), 'utf8')).toBe(
      'new main'
    )
    expect(api.getRemoteProjectVersion).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.anything(),
      '1'
    )
    expect(api.downloadRemoteProjectArchive).toHaveBeenLastCalledWith(
      expect.anything(),
      'one',
      '1',
      ['parts/deleted.bin']
    )
    await fs.redoPathDeletion(deletion)
    await expect(fs.readFile(path)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await fs.readFile(paths.join(root, 'main.kcl'), 'utf8')).toBe(
      'new main'
    )
    expect(diskWrite).not.toHaveBeenCalled()
  })

  it('does not overwrite a recreated path on undo or delete changed contents on redo', async () => {
    const { fs, path } = await setupDeletion()
    const deletion = await fs.deletePathWithRevision(path)
    await fs.writeFile(path, encoder.encode('other device replacement'))
    await expect(fs.restoreDeletedPath(deletion)).rejects.toThrow(
      'another entry'
    )
    expect(await fs.readFile(path, 'utf8')).toBe('other device replacement')
    expect(fs.saves.value.get('one')?.state).toBe('saved')
    await expect(fs.redoPathDeletion(deletion)).rejects.toThrow(
      'restored files have changed'
    )
    expect(await fs.readFile(path, 'utf8')).toBe('other device replacement')
  })

  it('keeps unrelated saves responsive during a seven-second historical download', async () => {
    const { fs, root, path } = await setupDeletion()
    const deletion = await fs.deletePathWithRevision(path)
    const gate = Promise.withResolvers<ArrayBuffer>()
    vi.mocked(api.downloadRemoteProjectArchive).mockReturnValueOnce(
      gate.promise
    )
    const restoration = fs.restoreDeletedPath(deletion)
    await vi.waitFor(() =>
      expect(api.downloadRemoteProjectArchive).toHaveBeenCalledTimes(2)
    )
    vi.useFakeTimers()
    await vi.advanceTimersByTimeAsync(7_000)
    await fs.writeFile(
      paths.join(root, 'main.kcl'),
      encoder.encode('saved during slow undo')
    )
    await expect(fs.readFile(path)).rejects.toMatchObject({ code: 'ENOENT' })
    gate.resolve(new ArrayBuffer(0))
    await restoration
    expect(await fs.readFile(path)).toEqual(new Uint8Array([0, 255, 42]))
    expect(await fs.readFile(paths.join(root, 'main.kcl'), 'utf8')).toBe(
      'saved during slow undo'
    )
  })

  it('rejects history from a different account before downloading contents', async () => {
    let account = 'account'
    const { fs, path } = await setupDeletion(() => account)
    const deletion = await fs.deletePathWithRevision(path)
    account = 'another account'
    await expect(fs.restoreDeletedPath(deletion)).rejects.toThrow(
      'different project or account'
    )
    expect(api.getRemoteProjectVersion).not.toHaveBeenCalled()
  })

  it('rejects offline mutations before staging them and permits editing after reconnect', async () => {
    vi.useFakeTimers()
    const { fs } = setup()
    const root = await fs.openProject('one')
    const path = paths.join(root, 'main.kcl')
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    try {
      await vi.advanceTimersByTimeAsync(7_000)
      const submittedOffline = fs.captureMutationGuard([path])
      for (const mutate of [
        () => fs.writeFile(path, encoder.encode('offline edit')),
        () => fs.mkdir(paths.join(root, 'parts')),
        () => fs.rename(path, paths.join(root, 'other.kcl')),
        () => fs.rm(path),
        () =>
          fs.batch(root, (backing) =>
            backing.writeFile(path, encoder.encode('batch edit'))
          ),
        () => fs.createProject('Offline project', []),
        () => fs.deleteProject('one'),
      ])
        await expect(mutate()).rejects.toThrow('read-only while offline')
      expect(await fs.readFile(path, 'utf8')).toBe(
        '@settings(kclVersion = 3.0)\n'
      )
      expect(api.updateRemoteProject).not.toHaveBeenCalled()
      expect(api.createRemoteProject).not.toHaveBeenCalled()
      expect(api.deleteRemoteProject).not.toHaveBeenCalled()
      online.mockReturnValue(true)
      expect(submittedOffline()).toBeInstanceOf(Error)
      const submittedOnline = fs.captureMutationGuard([path])
      online.mockReturnValue(false)
      await vi.advanceTimersByTimeAsync(7_000)
      expect(submittedOnline()).toBeInstanceOf(Error)
      online.mockReturnValue(true)
      await fs.writeFile(path, encoder.encode('online edit'))
      expect(api.updateRemoteProject).toHaveBeenCalledOnce()
      expect(await fs.readFile(path, 'utf8')).toBe('online edit')
    } finally {
      online.mockRestore()
    }
  })

  it('persists empty directories through a fresh cloud filesystem, then renames and removes them', async () => {
    vi.useFakeTimers()
    const first = setup().fs
    const root = await first.openProject('one')
    const response = Promise.withResolvers<typeof remote>()
    vi.mocked(api.updateRemoteProject).mockReturnValueOnce(response.promise)
    const creating = first.mkdir(paths.join(root, 'parts', 'empty'), {
      recursive: true,
    })
    await vi.advanceTimersByTimeAsync(7_000)
    expect(first.saves.value.get('one')?.state).toBe('saving')
    expect(api.updateRemoteProject).toHaveBeenCalledOnce()
    response.resolve({ ...remote, revision: '2' })
    await creating
    let archive = vi.mocked(api.updateRemoteProject).mock.calls.at(-1)![0].files
    expect(archive).toContainEqual({
      relativePath: CLOUD_DIRECTORIES_FILE,
      data: encoder.encode('["parts/empty"]'),
    })
    vi.mocked(parseProjectArchive).mockResolvedValueOnce(
      archive.map((file) => ({ ...file, data: new Uint8Array(file.data) }))
    )
    const reopened = setup().fs
    const nextRoot = await reopened.openProject('one')
    expect(await reopened.readdir(paths.join(nextRoot, 'parts'))).toEqual([
      'empty',
    ])
    await reopened.rename(
      paths.join(nextRoot, 'parts', 'empty'),
      paths.join(nextRoot, 'parts', 'renamed')
    )
    archive = vi.mocked(api.updateRemoteProject).mock.calls.at(-1)![0].files
    expect(archive).toContainEqual({
      relativePath: CLOUD_DIRECTORIES_FILE,
      data: encoder.encode('["parts/renamed"]'),
    })
    await reopened.rm(paths.join(nextRoot, 'parts'), { recursive: true })
    expect(
      vi.mocked(api.updateRemoteProject).mock.calls.at(-1)![0].deletedPaths
    ).toContain(CLOUD_DIRECTORIES_FILE)
    vi.useRealTimers()
  })

  it('downloads once on the first refresh and fetches new bytes when reopening', async () => {
    const { fs } = setup()
    const scene = {
      version_id: '1',
      glb_artifact_id: 'model',
      artifact_graph_id: 'graph',
      kcl_lib_version: '0.1.0',
      graph_schema_version: 1,
      filenames: { '0': { type: 'Main' } },
    }
    vi.mocked(api.getRemoteProject).mockResolvedValueOnce({ ...remote, scene })
    await fs.refreshProject('one')
    expect(api.getRemoteProject).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      'one',
      { includeScene: true }
    )
    expect(api.downloadRemoteProjectArchive).toHaveBeenCalledTimes(1)
    expect(fs.projects.value).toEqual([expect.objectContaining({ scene })])
    vi.mocked(api.getRemoteProject).mockResolvedValueOnce({
      ...remote,
      revision: '2',
      files: [
        {
          id: 'main-2',
          relative_path: 'main.kcl',
          byte_size: encoder.encode('updated remotely').length,
        },
      ],
    })
    vi.mocked(parseProjectArchive).mockResolvedValueOnce([
      { relativePath: 'main.kcl', data: encoder.encode('updated remotely') },
    ])
    await fs.refreshProject('one')
    expect(api.downloadRemoteProjectArchive).toHaveBeenCalledTimes(2)
    expect(fs.projects.value[0]).not.toHaveProperty('scene')
    expect(await readTextFile(fs, paths.join(fs.root, 'one', 'main.kcl'))).toBe(
      'updated remotely'
    )
    expect(api.updateRemoteProject).not.toHaveBeenCalled()
  })

  it.each(['archive', 'scene'] as const)(
    'starts both downloads together and shares the scene when the %s is slower',
    async (slower) => {
      vi.useFakeTimers()
      const { fs } = setup(undefined, async () => scene.kcl_lib_version)
      const archive = Promise.withResolvers<ArrayBuffer>()
      const download =
        Promise.withResolvers<
          Awaited<ReturnType<typeof api.downloadRemoteProjectScene>>
        >()
      const artifacts = { glb: new ArrayBuffer(24), graph: {} }
      vi.mocked(api.getRemoteProject).mockResolvedValueOnce({
        ...remote,
        entrypoint_path: 'main.kcl',
        scene,
      })
      vi.mocked(api.downloadRemoteProjectArchive).mockReturnValueOnce(
        archive.promise
      )
      vi.mocked(api.downloadRemoteProjectScene).mockReturnValueOnce(
        download.promise
      )

      const opening = fs.openProject('one')
      try {
        await vi.waitFor(() => {
          expect(api.downloadRemoteProjectArchive).toHaveBeenCalledOnce()
          expect(
            api.downloadRemoteProjectScene
          ).toHaveBeenCalledExactlyOnceWith(
            expect.anything(),
            'one',
            scene,
            expect.any(AbortSignal)
          )
        })
        if (slower === 'archive') {
          download.resolve(artifacts)
          await vi.advanceTimersByTimeAsync(12_000)
        }
      } finally {
        archive.resolve(new ArrayBuffer(0))
      }
      const root = await opening
      const entrypoint = paths.join(root, 'main.kcl')
      expect(await fs.readFile(entrypoint, 'utf8')).toContain('kclVersion')
      const candidate = fs.savedSceneFor('one', entrypoint)!
      expect(candidate).toBeDefined()
      const loading = candidate.load(
        scene.kcl_lib_version,
        new AbortController().signal
      )
      download.resolve(artifacts)
      await expect(loading).resolves.toEqual({
        ...artifacts,
        filenames: scene.filenames,
      })
      expect(api.downloadRemoteProjectScene).toHaveBeenCalledOnce()
    }
  )

  it.each(['failed', 'incompatible'] as const)(
    'opens the archive when the saved scene is %s',
    async (outcome) => {
      const { fs } = setup(undefined, async () =>
        outcome === 'incompatible' ? 'other-version' : scene.kcl_lib_version
      )
      vi.mocked(api.getRemoteProject).mockResolvedValueOnce({
        ...remote,
        entrypoint_path: 'main.kcl',
        scene,
      })
      const error = new Error('Scene unavailable')
      vi.mocked(api.downloadRemoteProjectScene).mockRejectedValueOnce(error)
      const root = await fs.openProject('one')
      const entrypoint = paths.join(root, 'main.kcl')
      expect(await fs.readFile(entrypoint, 'utf8')).toContain('kclVersion')
      const candidate = fs.savedSceneFor('one', entrypoint)!
      const loading = candidate.load(
        outcome === 'incompatible' ? 'other-version' : scene.kcl_lib_version,
        new AbortController().signal
      )
      if (outcome === 'incompatible') {
        await expect(loading).resolves.toBeUndefined()
        expect(api.downloadRemoteProjectScene).not.toHaveBeenCalled()
      } else {
        await expect(loading).rejects.toBe(error)
        expect(api.downloadRemoteProjectScene).toHaveBeenCalledOnce()
      }
    }
  )

  it('cancels the scene prefetch when the archive fails', async () => {
    const { fs } = setup(undefined, async () => scene.kcl_lib_version)
    vi.mocked(api.getRemoteProject).mockResolvedValueOnce({
      ...remote,
      entrypoint_path: 'main.kcl',
      scene,
    })
    vi.mocked(api.downloadRemoteProjectArchive).mockRejectedValueOnce(
      new Error('Archive unavailable')
    )

    await expect(fs.openProject('one')).rejects.toThrow('Archive unavailable')
    expect(api.downloadRemoteProjectScene).toHaveBeenCalledOnce()
    const signal = vi.mocked(api.downloadRemoteProjectScene).mock.calls[0][3]
    expect(signal.aborted).toBe(true)
  })

  it('only reuses scene artifacts for the saved entrypoint and discards them after an edit', async () => {
    const { fs } = setup()
    vi.mocked(api.getRemoteProject).mockResolvedValueOnce({
      ...remote,
      entrypoint_path: 'main.kcl',
      scene,
    })
    const root = await fs.openProject('one')
    const entrypoint = paths.join(root, 'main.kcl')
    expect(
      fs.savedSceneFor('one', paths.join(root, 'other.kcl'))
    ).toBeUndefined()
    const candidate = fs.savedSceneFor('one', entrypoint)
    expect(candidate).toBeDefined()
    const { signal } = new AbortController()
    await expect(
      candidate?.load('incompatible', signal)
    ).resolves.toBeUndefined()
    expect(api.downloadRemoteProjectScene).not.toHaveBeenCalled()

    const download = Promise.withResolvers<{
      glb: ArrayBuffer
      graph: unknown
    }>()
    vi.mocked(api.downloadRemoteProjectScene).mockReturnValueOnce(
      download.promise
    )
    const pending = candidate?.load(scene.kcl_lib_version, signal)
    expect(api.downloadRemoteProjectScene).toHaveBeenCalledWith(
      expect.anything(),
      'one',
      scene,
      signal
    )
    fs.editorChanged(entrypoint)
    download.resolve({
      glb: new ArrayBuffer(24),
      graph: { map: {}, itemCount: 0 },
    })
    await expect(pending).resolves.toBeUndefined()
  })

  it('preserves retained files in the next whole-project upload and deletes only paths from the refreshed snapshot', async () => {
    const { fs } = setup()
    const root = await fs.openProject('one')
    vi.mocked(api.getRemoteProject).mockResolvedValueOnce({
      ...remote,
      revision: 'refresh-revision',
      files: [
        ...remote.files,
        { id: 'new-1', relative_path: 'nested/data.bin', byte_size: 2 },
      ],
    })
    vi.mocked(parseProjectArchive).mockResolvedValueOnce([
      { relativePath: 'nested/data.bin', data: new Uint8Array([0, 255]) },
    ])
    await fs.refreshProject('one')
    expect(api.downloadRemoteProjectArchive).toHaveBeenLastCalledWith(
      expect.anything(),
      'one',
      'refresh-revision',
      ['new-1'],
      undefined
    )
    await fs.writeFile(paths.join(root, 'main.kcl'), encoder.encode('edited'))
    expect(api.updateRemoteProject).toHaveBeenLastCalledWith(
      expect.objectContaining({
        expectedRevision: 'refresh-revision',
        deletedPaths: [],
        files: expect.arrayContaining([
          { relativePath: 'main.kcl', data: encoder.encode('edited') },
          { relativePath: 'nested/data.bin', data: new Uint8Array([0, 255]) },
        ]),
      })
    )
    await fs.rm(paths.join(root, 'nested/data.bin'))
    expect(api.updateRemoteProject).toHaveBeenLastCalledWith(
      expect.objectContaining({
        expectedRevision: '2',
        deletedPaths: ['nested/data.bin'],
      })
    )
  })

  it('polls metadata without downloading unchanged project files', async () => {
    const { fs } = setup()
    await fs.openProject('one')
    vi.mocked(api.downloadRemoteProjectArchive).mockClear()
    expect(await fs.checkForUpdates('one', () => true)).toEqual({
      changed: false,
      refreshed: false,
    })
    expect(api.downloadRemoteProjectArchive).not.toHaveBeenCalled()
    expect(api.updateRemoteProject).not.toHaveBeenCalled()
  })

  it('coalesces probes and refreshes changed files once, including a matching Zookeeper notification', async () => {
    const { fs } = setup()
    const root = await fs.openProject('one')
    const gate = Promise.withResolvers<typeof remote>()
    vi.mocked(api.getRemoteProject)
      .mockReturnValueOnce(gate.promise)
      .mockResolvedValue(remoteSnapshot('2', 'remote edit'))
    vi.mocked(parseProjectArchive).mockResolvedValueOnce([
      { relativePath: 'main.kcl', data: encoder.encode('remote edit') },
    ])
    vi.mocked(api.downloadRemoteProjectArchive).mockClear()
    const first = fs.checkForUpdates('one', () => true)
    const second = fs.checkForUpdates('one', () => true)
    gate.resolve(remoteSnapshot('2', 'remote edit'))
    expect(await Promise.all([first, second])).toEqual([
      { changed: true, refreshed: true },
      { changed: true, refreshed: true },
    ])
    await fs.refreshProject('one', () => true, '2')
    expect(api.downloadRemoteProjectArchive).toHaveBeenCalledOnce()
    expect(await fs.readFile(paths.join(root, 'main.kcl'), 'utf8')).toBe(
      'remote edit'
    )
    expect(await fs.checkForUpdates('one', () => true)).toEqual({
      changed: false,
      refreshed: false,
    })
  })

  it('observes remote changes while dirty or Zookeeper is working, then refreshes when safe', async () => {
    const { fs } = setup()
    await fs.openProject('one')
    vi.mocked(api.getRemoteProject).mockResolvedValue(remoteSnapshot('2'))
    vi.mocked(api.downloadRemoteProjectArchive).mockClear()
    expect(await fs.checkForUpdates('one', () => false)).toEqual({
      changed: true,
      refreshed: false,
    })
    expect(await fs.checkForUpdates('one', () => false)).toEqual({
      changed: false,
      refreshed: false,
    })
    expect(api.downloadRemoteProjectArchive).not.toHaveBeenCalled()
    expect(await fs.checkForUpdates('one', () => true)).toEqual({
      changed: false,
      refreshed: true,
    })
  })

  it.each([false, true])(
    'keeps existing offline polling behavior without a new editor session (observed: %s)',
    async (observed) => {
      const { fs } = setup()
      const root = await fs.openProject('one')
      const path = paths.join(root, 'main.kcl')
      const original = await fs.readFile(path, 'utf8')
      const stop = observed
        ? fs.watchSnapshots({
            projectId: 'one',
            canApply: () => true,
            onApply: () => {},
          })
        : () => {}
      vi.mocked(api.getRemoteProject).mockResolvedValue(
        remoteSnapshot('2', 'remote edit')
      )
      vi.mocked(parseProjectArchive).mockResolvedValue([
        { relativePath: 'main.kcl', data: encoder.encode('remote edit') },
      ])
      const download = Promise.withResolvers<ArrayBuffer>()
      vi.mocked(api.downloadRemoteProjectArchive).mockReturnValueOnce(
        download.promise
      )
      const request = fs.checkForUpdates('one', () => true)
      await vi.waitFor(() =>
        expect(api.downloadRemoteProjectArchive).toHaveBeenCalledTimes(2)
      )
      const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
      try {
        download.resolve(new ArrayBuffer(0))
        if (observed)
          expect(await request).toEqual({ changed: true, refreshed: false })
        else await expect(request).rejects.toThrow('read-only while offline')
        expect(await fs.readFile(path, 'utf8')).toBe(original)
      } finally {
        online.mockRestore()
        stop()
      }
    }
  )

  it('discards a downloaded snapshot when editing or switching projects during the request', async () => {
    const { fs } = setup()
    const root = await fs.openProject('one')
    const file = paths.join(root, 'main.kcl')
    const original = await fs.readFile(file, 'utf8')
    vi.mocked(api.getRemoteProject).mockResolvedValue(
      remoteSnapshot('2', 'remote edit')
    )
    const gate = Promise.withResolvers<ArrayBuffer>()
    vi.mocked(api.downloadRemoteProjectArchive).mockReturnValueOnce(
      gate.promise
    )
    vi.mocked(parseProjectArchive).mockResolvedValueOnce([
      { relativePath: 'main.kcl', data: encoder.encode('remote edit') },
    ])
    const request = fs.checkForUpdates('one', () => true)
    await vi.waitFor(() =>
      expect(api.downloadRemoteProjectArchive).toHaveBeenCalledTimes(2)
    )
    fs.editorChanged(file)
    gate.resolve(new ArrayBuffer(0))
    expect(await request).toEqual({ changed: true, refreshed: false })
    expect(await fs.readFile(file, 'utf8')).toBe(original)

    let current = true
    const metadata = Promise.withResolvers<typeof remote>()
    vi.mocked(api.getRemoteProject).mockReturnValueOnce(metadata.promise)
    const stale = fs.checkForUpdates('one', () => current)
    current = false
    metadata.resolve({ ...remote, revision: '3' })
    expect(await stale).toEqual({ changed: true, refreshed: false })
    expect(await fs.readFile(file, 'utf8')).toBe(original)
  })

  it('pins a slow polling download to its observed revision while the cloud advances', async () => {
    const { fs } = setup()
    const root = await fs.openProject('one')
    const file = paths.join(root, 'main.kcl')
    vi.mocked(api.getRemoteProject)
      .mockResolvedValueOnce(remoteSnapshot('2', 'revision two'))
      .mockResolvedValue(remoteSnapshot('3', 'revision three'))
    vi.mocked(api.getRemoteProject).mockClear()
    vi.mocked(parseProjectArchive).mockResolvedValueOnce([
      { relativePath: 'main.kcl', data: encoder.encode('revision two') },
    ])
    const gate = Promise.withResolvers<ArrayBuffer>()
    vi.mocked(api.downloadRemoteProjectArchive).mockReturnValueOnce(
      gate.promise
    )
    const poll = fs.checkForUpdates('one', () => true)
    await vi.waitFor(() =>
      expect(api.downloadRemoteProjectArchive).toHaveBeenCalledTimes(2)
    )
    vi.useFakeTimers()
    await vi.advanceTimersByTimeAsync(7_000)
    expect(api.getRemoteProject).toHaveBeenCalledOnce()
    expect(api.downloadRemoteProjectArchive).toHaveBeenLastCalledWith(
      expect.anything(),
      'one',
      '2',
      ['main-2'],
      expect.any(AbortSignal)
    )
    expect(await fs.readFile(file, 'utf8')).toBe(
      '@settings(kclVersion = 3.0)\n'
    )
    gate.resolve(new ArrayBuffer(0))
    expect(await poll).toEqual({ changed: true, refreshed: true })
    expect(await fs.readFile(file, 'utf8')).toBe('revision two')
    vi.mocked(parseProjectArchive).mockResolvedValueOnce([
      { relativePath: 'main.kcl', data: encoder.encode('revision three') },
    ])
    expect(await fs.checkForUpdates('one', () => true)).toEqual({
      changed: true,
      refreshed: true,
    })
    expect(await fs.readFile(file, 'utf8')).toBe('revision three')
  })

  it('does not overwrite a failed save while polling', async () => {
    const { fs } = setup()
    const root = await fs.openProject('one')
    const file = paths.join(root, 'main.kcl')
    vi.mocked(api.updateRemoteProject).mockRejectedValueOnce(
      new Error('Conflict')
    )
    await expect(
      fs.writeFile(file, encoder.encode('unsaved edit'))
    ).rejects.toThrow('Conflict')
    vi.mocked(api.getRemoteProject).mockResolvedValue(remoteSnapshot('2'))
    vi.mocked(api.downloadRemoteProjectArchive).mockClear()
    expect(await fs.checkForUpdates('one', () => true)).toEqual({
      changed: true,
      refreshed: false,
    })
    expect(await fs.readFile(file, 'utf8')).toBe('unsaved edit')
    expect(api.downloadRemoteProjectArchive).not.toHaveBeenCalled()
    expect(fs.saves.peek().get('one')?.state).toBe('failed')
    await expect(fs.refreshProject('one', () => true, '1')).rejects.toThrow(
      'preserve unsaved changes'
    )
  })

  it('ignores metadata returned after a local save or account switch', async () => {
    let account = 'first'
    const { fs } = setup(() => account)
    const root = await fs.openProject('one')
    const gate = Promise.withResolvers<typeof remote>()
    vi.mocked(api.getRemoteProject).mockReturnValueOnce(gate.promise)
    const request = fs.checkForUpdates('one', () => true)
    await fs.writeFile(
      paths.join(root, 'main.kcl'),
      encoder.encode('local edit')
    )
    gate.resolve(remote)
    expect(await request).toEqual({ changed: false, refreshed: false })
    const other = Promise.withResolvers<typeof remote>()
    vi.mocked(api.getRemoteProject).mockReturnValueOnce(other.promise)
    const stale = fs.checkForUpdates('one', () => true)
    account = 'second'
    other.resolve({ ...remote, revision: '3' })
    expect(await stale).toEqual({ changed: false, refreshed: false })
    await expect(fs.checkForUpdates('one', () => true)).rejects.toThrow(
      'not open for this account'
    )
  })

  it('allows local saving during a slow download and discards the superseded snapshot', async () => {
    const { fs } = setup()
    const root = await fs.openProject('one')
    const file = paths.join(root, 'main.kcl')
    vi.mocked(api.getRemoteProject).mockResolvedValue(remoteSnapshot('remote'))
    const gate = Promise.withResolvers<ArrayBuffer>()
    vi.mocked(api.downloadRemoteProjectArchive).mockReturnValueOnce(
      gate.promise
    )
    const poll = fs.checkForUpdates('one', () => true)
    await vi.waitFor(() =>
      expect(api.downloadRemoteProjectArchive).toHaveBeenCalledTimes(2)
    )
    vi.useFakeTimers()
    await vi.advanceTimersByTimeAsync(7_000)
    expect(await fs.readFile(file, 'utf8')).toBe(
      '@settings(kclVersion = 3.0)\n'
    )
    await fs.writeFile(file, encoder.encode('saved while downloading'))
    expect(api.updateRemoteProject).toHaveBeenCalledOnce()
    gate.resolve(new ArrayBuffer(0))
    expect(await poll).toEqual({ changed: true, refreshed: false })
    expect(await fs.readFile(file, 'utf8')).toBe('saved while downloading')
  })

  it('works through the filesystem interface and waits for acknowledged saves without blocking memory reads', async () => {
    const { fs, diskWrite, diskRemove } = setup()
    const backing: IZooDesignStudioFS = fs
    await backing.attach()
    const root = await fs.openProject('one')
    expect(fs.savedRevision('one')).toBe('1')
    const file = paths.join(root, 'main.kcl')
    const gate = Promise.withResolvers<typeof remote>()
    vi.mocked(api.updateRemoteProject).mockReturnValueOnce(gate.promise)
    const bytes = encoder.encode('changed')
    const resolved = vi.fn()
    const write = backing.writeFile(file, bytes).then(resolved)
    bytes.fill(0)
    await vi.waitFor(() =>
      expect(api.updateRemoteProject).toHaveBeenCalledOnce()
    )
    vi.useFakeTimers()
    await vi.advanceTimersByTimeAsync(7_000)
    expect(api.updateRemoteProject).toHaveBeenCalledOnce()
    expect(resolved).not.toHaveBeenCalled()
    expect(fs.pending()).toBe(1)
    expect(fs.savedRevision('one')).toBeUndefined()
    expect(await backing.readFile(file, 'utf8')).toBe('changed')
    expect(await backing.readFile(file, { encoding: 'utf-8' })).toBe('changed')
    const copy = await backing.readFile(file)
    copy.fill(0)
    expect(await backing.readFile(file)).toEqual(encoder.encode('changed'))
    gate.resolve({ ...remote, revision: '2' })
    await write
    expect(fs.savedRevision('one')).toBe('2')
    expect(fs.saves.value.get('one')?.state).toBe('saved')
    expect(api.updateRemoteProject).toHaveBeenCalledWith(
      expect.objectContaining({ expectedRevision: '1' })
    )
    expect(diskWrite).not.toHaveBeenCalled()
    expect(diskRemove).not.toHaveBeenCalled()
  })

  it('does not upload identical bytes, including after a remote refresh', async () => {
    const { fs } = setup()
    const root = await fs.openProject('one')
    await fs.refreshProject('one', () => true, 'remote-revision')
    const file = paths.join(root, 'main.kcl')
    await fs.writeFile(file, new Uint8Array(await fs.readFile(file)))
    expect(api.updateRemoteProject).not.toHaveBeenCalled()
    expect(fs.saves.value.get('one')?.state).toBe('saved')
    await fs.writeFile(file, encoder.encode('user edit'))
    expect(api.updateRemoteProject).toHaveBeenCalledOnce()
  })

  it('includes a staged thumbnail in the next file save without another PUT', async () => {
    const { fs } = setup()
    const root = await fs.openProject('one')
    vi.useFakeTimers()
    const thumbnail = new Uint8Array([1, 2])
    await fs.stageThumbnail(root, thumbnail)
    thumbnail.fill(9)
    expect(api.updateRemoteProject).not.toHaveBeenCalled()
    await fs.writeFile(paths.join(root, 'main.kcl'), encoder.encode('edited'))
    expect(api.updateRemoteProject).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        files: expect.arrayContaining([
          { relativePath: 'thumbnail.png', data: new Uint8Array([1, 2]) },
          { relativePath: 'main.kcl', data: encoder.encode('edited') },
        ]),
      })
    )
    await vi.advanceTimersByTimeAsync(3_000)
    expect(api.updateRemoteProject).toHaveBeenCalledOnce()
    expect(await fs.readFile(paths.join(root, 'thumbnail.png'))).toEqual(
      new Uint8Array([1, 2])
    )
  })

  it('defers the newest thumbnail until three seconds after typing stops', async () => {
    const { fs } = setup()
    const root = await fs.openProject('one')
    vi.useFakeTimers()
    await fs.stageThumbnail(root, new Uint8Array([1]))
    await fs.stageThumbnail(root, new Uint8Array([2]))
    await vi.advanceTimersByTimeAsync(2_000)
    fs.editorChanged(paths.join(root, 'main.kcl'))
    await vi.advanceTimersByTimeAsync(2_999)
    expect(api.updateRemoteProject).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(api.updateRemoteProject).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        files: expect.arrayContaining([
          { relativePath: 'thumbnail.png', data: new Uint8Array([2]) },
        ]),
      })
    )
  })

  it('keeps a thumbnail generated during an in-flight save for the next save', async () => {
    const { fs } = setup()
    const root = await fs.openProject('one')
    vi.useFakeTimers()
    const gate = Promise.withResolvers<typeof remote>()
    vi.mocked(api.updateRemoteProject).mockReturnValueOnce(gate.promise)
    await fs.stageThumbnail(root, new Uint8Array([1]))
    const saving = fs.writeFile(
      paths.join(root, 'main.kcl'),
      encoder.encode('edited')
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(api.updateRemoteProject).toHaveBeenCalledOnce()
    await fs.stageThumbnail(root, new Uint8Array([2]))
    await vi.advanceTimersByTimeAsync(7_000)
    expect(api.updateRemoteProject).toHaveBeenCalledOnce()
    expect(fs.pending()).toBeGreaterThan(0)
    gate.resolve({ ...remote, revision: '2' })
    await saving
    await vi.advanceTimersByTimeAsync(3_000)
    expect(api.updateRemoteProject).toHaveBeenCalledTimes(2)
    expect(api.updateRemoteProject).toHaveBeenLastCalledWith(
      expect.objectContaining({
        files: expect.arrayContaining([
          { relativePath: 'thumbnail.png', data: new Uint8Array([2]) },
        ]),
      })
    )
  })

  it('does not upload again when the idle timer fires during a save that includes its thumbnail', async () => {
    const { fs } = setup()
    const root = await fs.openProject('one')
    vi.useFakeTimers()
    const gate = Promise.withResolvers<typeof remote>()
    vi.mocked(api.updateRemoteProject).mockReturnValueOnce(gate.promise)
    await fs.stageThumbnail(root, new Uint8Array([1]))
    const saving = fs.writeFile(
      paths.join(root, 'main.kcl'),
      encoder.encode('edited')
    )
    await vi.advanceTimersByTimeAsync(7_000)
    expect(api.updateRemoteProject).toHaveBeenCalledOnce()
    gate.resolve({ ...remote, revision: '2' })
    await saving
    await vi.advanceTimersByTimeAsync(0)
    expect(fs.pending()).toBe(0)
    expect(api.updateRemoteProject).toHaveBeenCalledOnce()
  })

  it('does not download its own thumbnail while the save is still being acknowledged', async () => {
    const { fs } = setup()
    const root = await fs.openProject('one')
    vi.useFakeTimers()
    const save = Promise.withResolvers<typeof remote>()
    vi.mocked(api.updateRemoteProject).mockReturnValueOnce(save.promise)
    await fs.stageThumbnail(root, new Uint8Array([1, 2]))
    await vi.advanceTimersByTimeAsync(3_000)
    expect(api.updateRemoteProject).toHaveBeenCalledOnce()

    const saved = {
      ...remote,
      revision: '2',
      files: [
        ...remote.files,
        {
          id: 'thumbnail-2',
          relative_path: 'thumbnail.png',
          byte_size: 2,
          sha256: 'thumbnail-hash',
        },
      ],
    }
    vi.mocked(api.getRemoteProject).mockResolvedValue(saved)
    try {
      await expect(fs.checkForUpdates('one', () => true)).resolves.toEqual({
        changed: true,
        refreshed: false,
      })
      expect(api.downloadRemoteProjectArchive).toHaveBeenCalledOnce()
    } finally {
      save.resolve(saved)
      await vi.advanceTimersByTimeAsync(0)
    }

    await expect(fs.checkForUpdates('one', () => true)).resolves.toEqual({
      changed: false,
      refreshed: false,
    })
    expect(api.downloadRemoteProjectArchive).toHaveBeenCalledOnce()
  })

  it('cancels delayed thumbnail uploads before deleting a cloud project', async () => {
    const { fs } = setup()
    const root = await fs.openProject('one')
    vi.useFakeTimers()
    const gate = Promise.withResolvers<undefined>()
    vi.mocked(api.deleteRemoteProject).mockReturnValueOnce(gate.promise)
    await fs.stageThumbnail(root, new Uint8Array([1]))
    const deleted = vi.fn()
    const deleting = fs.deleteProject('one').then(deleted)
    await vi.advanceTimersByTimeAsync(7_000)
    expect(api.deleteRemoteProject).toHaveBeenCalledOnce()
    expect(api.updateRemoteProject).not.toHaveBeenCalled()
    expect(deleted).not.toHaveBeenCalled()
    gate.resolve(undefined)
    await deleting
    expect(deleted).toHaveBeenCalledOnce()
  })

  it('flushes a pending thumbnail and cancels its timer when storage is disposed', async () => {
    const { fs } = setup()
    const root = await fs.openProject('one')
    vi.useFakeTimers()
    await fs.stageThumbnail(root, new Uint8Array([1]))
    await fs.detach()
    expect(api.updateRemoteProject).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(3_000)
    expect(api.updateRemoteProject).toHaveBeenCalledOnce()
  })

  it('retains a failed thumbnail upload for explicit retry', async () => {
    const { fs } = setup()
    const root = await fs.openProject('one')
    vi.useFakeTimers()
    await fs.stageThumbnail(root, new Uint8Array([3]))
    vi.mocked(api.updateRemoteProject).mockRejectedValueOnce(
      new Error('Offline')
    )
    await vi.advanceTimersByTimeAsync(3_000)
    expect(fs.saves.value.get('one')?.state).toBe('failed')
    await fs.retry('one')
    expect(api.updateRemoteProject).toHaveBeenLastCalledWith(
      expect.objectContaining({
        files: expect.arrayContaining([
          { relativePath: 'thumbnail.png', data: new Uint8Array([3]) },
        ]),
      })
    )
    await vi.advanceTimersByTimeAsync(3_000)
    expect(api.updateRemoteProject).toHaveBeenCalledTimes(2)
  })

  it('persists nested directory operations and exact deletion intent through raw fs-zds calls', async () => {
    const { fs, diskRemove } = setup()
    const root = await fs.openProject('one')
    const nested = paths.join(root, 'parts', 'nested')
    await fs.mkdir(nested, { recursive: true })
    await fs.writeFile(paths.join(nested, 'data.bin'), new Uint8Array([0, 255]))
    await fs.cp(paths.join(root, 'parts'), paths.join(root, 'copy'), {
      recursive: true,
      force: false,
    })
    await fs.rename(paths.join(root, 'copy'), paths.join(root, 'renamed'))
    expect(await fs.readdir(paths.join(root, 'renamed', 'nested'))).toEqual([
      'data.bin',
    ])
    expect(
      await fs.readFile(paths.join(root, 'renamed', 'nested', 'data.bin'))
    ).toEqual(new Uint8Array([0, 255]))
    await fs.rm(paths.join(root, 'parts'), { recursive: true })
    expect(api.updateRemoteProject).toHaveBeenLastCalledWith(
      expect.objectContaining({ deletedPaths: ['parts/nested/data.bin'] })
    )
    await fs.rm(root, { recursive: true })
    expect(api.deleteRemoteProject).toHaveBeenCalledWith(
      expect.anything(),
      'one'
    )
    expect(await fs.readdir(fs.root)).toEqual([])
    expect(diskRemove).not.toHaveBeenCalled()
  })

  it('retains rejected saves for retry and refuses a refresh over the unsaved bytes', async () => {
    const { fs } = setup()
    const root = await fs.openProject('one')
    const file = paths.join(root, 'main.kcl')
    vi.mocked(api.updateRemoteProject).mockRejectedValueOnce(
      new Error('Revision conflict')
    )
    await expect(fs.writeFile(file, encoder.encode('unsaved'))).rejects.toThrow(
      'Revision conflict'
    )
    await expect(fs.refreshProject('one')).rejects.toThrow(
      'preserve unsaved changes'
    )
    expect(await fs.readFile(file, 'utf8')).toBe('unsaved')
    await fs.retry('one')
    expect(api.updateRemoteProject).toHaveBeenLastCalledWith(
      expect.objectContaining({ expectedRevision: '1' })
    )
  })

  it('retains edits after a save fails seven seconds later and retries the acknowledged revision', async () => {
    const { fs } = setup()
    const root = await fs.openProject('one')
    const file = paths.join(root, 'main.kcl')
    const gate = Promise.withResolvers<typeof remote>()
    vi.mocked(api.updateRemoteProject).mockReturnValueOnce(gate.promise)
    const saving = fs.writeFile(file, encoder.encode('unsaved'))
    // Attach the rejection assertion before releasing the failed request.
    const rejected = expect(saving).rejects.toThrow('Connection lost')
    await vi.waitFor(() =>
      expect(api.updateRemoteProject).toHaveBeenCalledOnce()
    )
    vi.useFakeTimers()
    await vi.advanceTimersByTimeAsync(7_000)
    expect(fs.saves.value.get('one')?.state).toBe('saving')
    expect(await fs.readFile(file, 'utf8')).toBe('unsaved')
    expect(api.updateRemoteProject).toHaveBeenCalledOnce()
    gate.reject(new Error('Connection lost'))
    await rejected
    expect(fs.saves.value.get('one')?.state).toBe('failed')
    expect(await fs.readFile(file, 'utf8')).toBe('unsaved')
    await fs.retry('one')
    expect(api.updateRemoteProject).toHaveBeenCalledTimes(2)
    expect(api.updateRemoteProject).toHaveBeenLastCalledWith(
      expect.objectContaining({
        expectedRevision: '1',
        files: expect.arrayContaining([
          { relativePath: 'main.kcl', data: encoder.encode('unsaved') },
        ]),
      })
    )
    expect(fs.saves.value.get('one')?.state).toBe('saved')
    expect(fs.pending()).toBe(0)
  })

  it.each([false, true])(
    'acknowledges an identical rejected upload without discarding the next edit (thumbnail: %s)',
    async (thumbnail) => {
      vi.useFakeTimers()
      const { fs } = setup()
      const root = await fs.openProject('one')
      const file = paths.join(root, 'main.kcl')
      const gate = Promise.withResolvers<typeof remote>()
      vi.mocked(api.updateRemoteProject)
        .mockReturnValueOnce(gate.promise)
        .mockResolvedValue({ ...remote, revision: '4' })
      const reconciled = vi.fn()
      fs.subscribeReconciled(reconciled)
      if (thumbnail)
        await fs.stageThumbnail(root, new Uint8Array([0, 255, 128]))
      const first = fs.writeFile(file, encoder.encode('first committed shape'))
      const next = fs.writeFile(file, encoder.encode('newer committed shape'))
      await vi.advanceTimersByTimeAsync(7_000)
      expect(api.updateRemoteProject).toHaveBeenCalledTimes(1)
      vi.mocked(api.getRemoteProject).mockResolvedValue({
        ...remote,
        revision: '3',
      })
      vi.mocked(parseProjectArchive).mockResolvedValue([
        {
          relativePath: 'main.kcl',
          data: encoder.encode('first committed shape'),
        },
        ...(thumbnail
          ? [
              {
                relativePath: 'thumbnail.png',
                data: new Uint8Array([0, 255, 128]),
              },
            ]
          : []),
      ])
      gate.reject(new api.CloudApiError(409, 'Already uploaded'))
      await Promise.all([first, next])
      await vi.advanceTimersByTimeAsync(0)
      expect(reconciled).not.toHaveBeenCalled()
      if (thumbnail)
        expect(await fs.readFile(paths.join(root, 'thumbnail.png'))).toEqual(
          new Uint8Array([0, 255, 128])
        )
      expect(await fs.readFile(file, 'utf8')).toBe('newer committed shape')
      expect(api.updateRemoteProject).toHaveBeenLastCalledWith(
        expect.objectContaining({ expectedRevision: '3' })
      )
      expect(fs.saves.value.get('one')?.state).toBe('saved')
    }
  )

  it.each(['same', 'different'] as const)(
    'adopts the cloud snapshot after a lost acknowledgement and conflict (%s contents)',
    async (contents) => {
      const { fs, diskWrite } = setup()
      const root = await fs.openProject('one')
      const file = paths.join(root, 'main.kcl')
      const submitted = 'uploaded before connection loss'
      vi.mocked(api.updateRemoteProject).mockRejectedValueOnce(
        new Error('Connection lost')
      )
      await expect(
        fs.writeFile(file, encoder.encode(submitted))
      ).rejects.toThrow('Connection lost')
      const cloudCode = contents === 'same' ? submitted : 'another client won'
      vi.mocked(api.getRemoteProject).mockResolvedValue({
        ...remote,
        revision: '3',
      })
      vi.mocked(parseProjectArchive).mockResolvedValue([
        { relativePath: 'main.kcl', data: encoder.encode(cloudCode) },
        {
          relativePath: 'nested/new.kcl',
          data: encoder.encode('remote addition'),
        },
      ])
      const gate = Promise.withResolvers<typeof remote>()
      vi.mocked(api.updateRemoteProject).mockReturnValueOnce(gate.promise)
      const reconciled = vi.fn()
      fs.subscribeReconciled(reconciled)
      const retry = fs.retry('one')
      const staleWrite = fs.writeFile(file, encoder.encode('queued stale edit'))
      const canceled = expect(staleWrite).rejects.toThrow(
        'queued operation canceled'
      )
      await vi.waitFor(() =>
        expect(api.updateRemoteProject).toHaveBeenCalledTimes(2)
      )
      vi.useFakeTimers()
      await fs.stageThumbnail(root, new Uint8Array([99]))
      await vi.advanceTimersByTimeAsync(7_000)
      gate.reject(new api.CloudApiError(409, 'Revision changed'))
      await retry
      await canceled
      await vi.advanceTimersByTimeAsync(7_000)
      expect(await fs.readFile(file, 'utf8')).toBe(cloudCode)
      expect(
        await fs.readFile(paths.join(root, 'nested/new.kcl'), 'utf8')
      ).toBe('remote addition')
      expect(fs.saves.value.get('one')?.state).toBe('saved')
      expect(reconciled).toHaveBeenCalledOnce()
      expect(api.updateRemoteProject).toHaveBeenCalledTimes(2)
      expect(api.updateRemoteProject).toHaveBeenLastCalledWith(
        expect.objectContaining({ expectedRevision: '1' })
      )
      expect(diskWrite).not.toHaveBeenCalled()
      vi.useRealTimers()
      await fs.writeFile(file, encoder.encode('fresh edit after recovery'))
      expect(api.updateRemoteProject).toHaveBeenLastCalledWith(
        expect.objectContaining({ expectedRevision: '3' })
      )
    }
  )

  it('does not stage stale thumbnails while a conflict snapshot is downloading', async () => {
    const { fs } = setup()
    const root = await fs.openProject('one')
    const gate = Promise.withResolvers<ArrayBuffer>()
    vi.mocked(api.updateRemoteProject).mockRejectedValueOnce(
      new api.CloudApiError(409, 'Revision changed')
    )
    vi.mocked(api.downloadRemoteProjectArchive).mockReturnValueOnce(
      gate.promise
    )
    const saving = fs.writeFile(
      paths.join(root, 'main.kcl'),
      encoder.encode('old edit')
    )
    await vi.waitFor(() =>
      expect(api.downloadRemoteProjectArchive).toHaveBeenCalledTimes(2)
    )
    await expect(fs.stageThumbnail(root, new Uint8Array([99]))).rejects.toThrow(
      'being reconciled'
    )
    await expect(
      fs.writeFile(
        paths.join(root, 'main.kcl'),
        encoder.encode('typed during recovery')
      )
    ).rejects.toThrow('Retry before editing')
    vi.useFakeTimers()
    await vi.advanceTimersByTimeAsync(7_000)
    gate.resolve(new ArrayBuffer(0))
    await saving
    await vi.advanceTimersByTimeAsync(7_000)
    expect(api.updateRemoteProject).toHaveBeenCalledOnce()
  })

  it('retries a failed conflict download without uploading the stale snapshot again', async () => {
    const { fs } = setup()
    const root = await fs.openProject('one')
    const file = paths.join(root, 'main.kcl')
    vi.mocked(api.updateRemoteProject).mockRejectedValueOnce(
      new api.CloudApiError(409, 'Revision changed')
    )
    vi.mocked(api.downloadRemoteProjectArchive).mockRejectedValueOnce(
      new Error('Download unavailable')
    )
    await expect(fs.writeFile(file, encoder.encode('stale'))).rejects.toThrow(
      'Download unavailable'
    )
    expect(fs.saves.value.get('one')?.state).toBe('failed')
    vi.mocked(api.getRemoteProject).mockResolvedValue({
      ...remote,
      revision: '4',
    })
    vi.mocked(parseProjectArchive).mockResolvedValue([
      { relativePath: 'main.kcl', data: encoder.encode('cloud truth') },
    ])
    await fs.retry('one')
    expect(await fs.readFile(file, 'utf8')).toBe('cloud truth')
    expect(api.updateRemoteProject).toHaveBeenCalledOnce()
    expect(fs.saves.value.get('one')?.state).toBe('saved')
  })

  it('discards a conflict download completed after the account changes', async () => {
    let account = 'first'
    const { fs } = setup(() => account)
    const root = await fs.openProject('one')
    const gate = Promise.withResolvers<ArrayBuffer>()
    vi.mocked(api.updateRemoteProject).mockRejectedValueOnce(
      new api.CloudApiError(409, 'Revision changed')
    )
    vi.mocked(api.downloadRemoteProjectArchive).mockReturnValueOnce(
      gate.promise
    )
    const reconciled = vi.fn()
    fs.subscribeReconciled(reconciled)
    const saving = fs.writeFile(
      paths.join(root, 'main.kcl'),
      encoder.encode('stale')
    )
    const rejected = expect(saving).rejects.toThrow(
      'changed during reconciliation'
    )
    await vi.waitFor(() =>
      expect(api.downloadRemoteProjectArchive).toHaveBeenCalledTimes(2)
    )
    vi.useFakeTimers()
    await vi.advanceTimersByTimeAsync(7_000)
    account = 'second'
    gate.resolve(new ArrayBuffer(0))
    await rejected
    expect(reconciled).not.toHaveBeenCalled()
  })

  it('hides the previous account catalog while a new list is pending and rejects late results', async () => {
    const account = signal('first')
    const { fs } = setup(() => account.value)
    vi.mocked(api.listRemoteProjects).mockResolvedValueOnce([remote])
    await fs.listProjects()
    const old = Promise.withResolvers<(typeof remote)[]>()
    vi.mocked(api.listRemoteProjects).mockReturnValueOnce(old.promise)
    const oldRequest = fs.listProjects()
    account.value = 'second'
    expect(fs.projects.value).toEqual([])
    expect(fs.projectListStatus.value).toBe('unloaded')
    expect(fs.projectsLoading.value).toBe(false)
    const next = Promise.withResolvers<(typeof remote)[]>()
    vi.mocked(api.listRemoteProjects).mockReturnValueOnce(next.promise)
    const nextRequest = fs.listProjects()
    const oldOptions = vi.mocked(api.listRemoteProjects).mock.calls[1][1]
    expect(oldOptions?.signal?.aborted).toBe(true)
    expect(fs.projectsLoading.value).toBe(true)
    oldOptions?.onPage?.([remote])
    expect(fs.projects.value).toEqual([])
    old.resolve([remote])
    await oldRequest
    expect(fs.projects.value).toEqual([])
    expect(fs.projectsLoading.value).toBe(true)
    next.resolve([{ ...remote, id: 'second-project' }])
    await nextRequest
    expect(fs.projectsLoading.value).toBe(false)
    expect(fs.projects.value.map((project) => project.id)).toEqual([
      'second-project',
    ])
  })

  it('updates an opened project through ownership transfer and library assignment', async () => {
    const { fs } = setup()
    vi.mocked(api.getRemoteProject).mockResolvedValue({
      ...remote,
      library_id: 'personal-library',
    })
    const transferred = {
      ...remote,
      metadata_revision: 'after-transfer',
      access: {
        can_edit: true,
        can_delete: true,
        can_manage_organization: true,
        scope: 'organization' as const,
        organization_id: 'org',
      },
    }
    vi.mocked(api.transferRemoteProjectToOrganization).mockResolvedValue(
      transferred
    )
    vi.mocked(api.updateRemoteProjectLibrary).mockResolvedValue({
      ...transferred,
      library_id: 'target',
    })

    await fs.openProject('one')
    await expect(fs.transferProjectToOrganization('one')).resolves.toBe(
      transferred
    )
    await fs.withProject('one', async ({ remote }) => {
      expect(remote.library_id).toBeUndefined()
      expect(remote.access).toEqual(transferred.access)
    })
    await fs.changeProjectLibrary(
      'one',
      'target',
      transferred.metadata_revision
    )
    await fs.withProject('one', async ({ remote }) => {
      expect(remote.library_id).toBe('target')
    })
    expect(api.downloadRemoteProjectArchive).toHaveBeenCalledTimes(1)
  })

  it('reads the new revision only when a personal library still needs assigning', async () => {
    const { fs } = setup()
    const personal = { ...remote, metadata_revision: 'personal-revision' }
    vi.mocked(api.getRemoteProject).mockResolvedValue(personal)

    await expect(
      fs.transferProjectToPersonal('one', false)
    ).resolves.toBeUndefined()
    expect(api.getRemoteProject).not.toHaveBeenCalled()

    await expect(fs.transferProjectToPersonal('two', true)).resolves.toBe(
      personal
    )
    expect(api.transferRemoteProjectToPersonal).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      'two'
    )
    expect(api.getRemoteProject).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      'two'
    )
  })

  it('rejects read-only edits before changing files and leaves snapshots available for cloning', async () => {
    const { fs } = setup()
    vi.mocked(api.getRemoteProject).mockResolvedValue({
      ...remote,
      access: {
        can_edit: false,
        can_delete: false,
        can_manage_organization: false,
        scope: 'organization',
      },
    })
    const root = await fs.openProject('one')
    await fs.refreshProject('one')
    const before = await fs.snapshot('one')
    await expect(
      fs.writeFile(paths.join(root, 'main.kcl'), encoder.encode('unsaved'))
    ).rejects.toThrow('read-only')
    expect(await fs.snapshot('one')).toEqual(before)
    expect(fs.isReadOnlyProject('one')).toBe(true)
    expect(fs.saves.value.get('one')?.state).toBe('saved')
    await fs.refreshProject('one')
    expect(api.updateRemoteProject).not.toHaveBeenCalled()
  })

  it('rejects stale-account reads, mutations, and deletion', async () => {
    let account = 'first'
    const { fs } = setup(() => account)
    const root = await fs.openProject('one')
    const file = paths.join(root, 'main.kcl')
    account = 'second'
    expect(await fs.readdir(fs.root)).toEqual([])
    await expect(fs.readFile(file)).rejects.toThrow('different account')
    await expect(fs.access(file, 0)).rejects.toThrow('different account')
    await expect(fs.writeFile(file, encoder.encode('new'))).rejects.toThrow(
      'changing accounts'
    )
    await expect(fs.rm(root, { recursive: true })).rejects.toThrow(
      'different account'
    )
    expect(api.updateRemoteProject).not.toHaveBeenCalled()
    expect(api.deleteRemoteProject).not.toHaveBeenCalled()
  })

  it('batches memory mutations into one save and drains queued saves on detach', async () => {
    const { fs } = setup()
    const root = await fs.openProject('one')
    await fs.batch(root, async (memory) => {
      await memory.mkdir(paths.join(root, 'nested'))
      await memory.writeFile(
        paths.join(root, 'nested', 'new.bin'),
        new Uint8Array([1, 2])
      )
      await memory.rm(paths.join(root, 'main.kcl'))
    })
    expect(api.updateRemoteProject).toHaveBeenCalledOnce()
    const gate = Promise.withResolvers<typeof remote>()
    vi.mocked(api.updateRemoteProject).mockReturnValueOnce(gate.promise)
    const write = fs.writeFile(
      paths.join(root, 'nested', 'new.bin'),
      new Uint8Array([3])
    )
    const drained = vi.fn()
    const detach = fs.detach().then(drained)
    await vi.waitFor(() =>
      expect(api.updateRemoteProject).toHaveBeenCalledTimes(2)
    )
    vi.useFakeTimers()
    await vi.advanceTimersByTimeAsync(7_000)
    expect(api.updateRemoteProject).toHaveBeenCalledTimes(2)
    expect(drained).not.toHaveBeenCalled()
    gate.resolve({ ...remote, revision: '3' })
    await Promise.all([write, detach])
    expect(drained).toHaveBeenCalledOnce()
  })
})
