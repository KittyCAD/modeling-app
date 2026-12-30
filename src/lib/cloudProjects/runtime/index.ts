import { CLOUD_MOUNT_ROOT } from '@src/lib/cloudProjects/runtime/paths'
import { isErr, reportRejection } from '@src/lib/trap'
import {
  downloadDeletedCloudEntries,
  isDeletedCloudPath,
  type CloudFileDeletion,
} from '@src/lib/cloudProjects/runtime/deletion'
import {
  CLOUD_DIRECTORIES_FILE,
  decodeCloudDirectories,
  encodeCloudDirectories,
} from '@src/lib/cloudProjects/runtime/directories'
import { subscribeToSet } from '@src/lib/utils'
import { incrementMapCounter } from '@src/lib/utils'
import { planCloudRefresh } from '@src/lib/cloudProjects/runtime/refresh'
import { FileAlreadyExists } from '@src/lib/fileSystem/fileOperations'
import { getContainedRelativePath } from '@src/lib/fileSystem/pathContainment'
import {
  PROJECT_IMAGE_NAME,
  PROJECT_SETTINGS_FILE_NAME,
} from '@src/lib/constants'
import { batch, computed, signal } from '@preact/signals-core'
import { v4 } from 'uuid'
import * as api from '@src/lib/cloudProjects/runtime/api'
import {
  parseProjectArchive,
  withProjectTitleInArchiveFiles,
  withUpdatedProjectTomlInArchiveFiles,
} from '@src/lib/cloudProjects/runtime/archive'
import type {
  CloudApiConfig,
  ProjectArchiveFile,
  RemoteProject,
  RemoteProjectSummary,
} from '@src/lib/cloudProjects/runtime/types'
import { createMemoryFileSystem } from '@src/lib/fs-zds/memory'
import { prepareProjectTomlForDuplication } from '@src/lib/projectTomlMetadata'
import type { IZooDesignStudioFS } from '@src/lib/fs-zds/interface'
import { isOffline } from '@src/lib/networkStatus'

const offlineError = () =>
  new Error('Cloud projects are read-only while offline. Reconnect to edit.')

export interface CloudFileChange {
  readonly path: string
  readonly eventType: 'add' | 'change' | 'unlink' | 'addDir' | 'unlinkDir'
}

export interface CloudSaveState {
  readonly state: 'saved' | 'saving' | 'failed'
  readonly error?: unknown
}
interface OpenCloudProject {
  remote: RemoteProject
  owner: string | undefined
  baseUrl: string | undefined
  sceneCheckedAt?: number
  acknowledgedPaths: Set<string>
  queue: Promise<unknown>
  generation: number
  needsReconciliation: boolean
  observedRevision: RemoteProject['revision']
}

interface SavedScenePrefetch {
  artifacts: Promise<
    Awaited<ReturnType<typeof api.downloadRemoteProjectScene>> | undefined
  >
  cancel: () => void
}

export interface CloudProjectUpdate {
  readonly changed: boolean
  readonly refreshed: boolean
}

type CreateProjectOptions = { libraryId?: string; defaultFile?: string }

const downloadArchive = async (
  ...args: Parameters<typeof api.downloadRemoteProjectArchive>
) => parseProjectArchive(await api.downloadRemoteProjectArchive(...args))

export async function hydrateCloudProject(
  memory: ReturnType<typeof createMemoryFileSystem>,
  projectRoot: string,
  archive: readonly ProjectArchiveFile[]
) {
  // Validate the complete archive before inserting any bytes.
  const entries = archive.map((file) => {
    const path = memory.resolve(projectRoot, file.relativePath)
    if (!getContainedRelativePath(memory, projectRoot, path)) {
      // eslint-disable-next-line suggest-no-throw/suggest-no-throw
      throw new Error('Cloud archive contains a path outside its project.')
    }
    return { path, data: file.data }
  })
  const directoryMetadata = archive.find(
    (file) => file.relativePath === CLOUD_DIRECTORIES_FILE
  )
  const directories = directoryMetadata
    ? decodeCloudDirectories(directoryMetadata.data)
    : []
  // Validate file/directory collisions before replacing the live snapshot.
  for (const directory of directories)
    if (
      archive.some(
        (file) =>
          directory === file.relativePath ||
          directory.startsWith(`${file.relativePath}/`)
      )
    )
      return Promise.reject(
        new Error('Cloud directory metadata conflicts with a file.')
      )
  memory.replaceDirectory(projectRoot, entries)
  for (const directory of directories)
    await memory.mkdir(memory.join(projectRoot, directory), {
      recursive: true,
    })
}

/** A cloud filesystem backed by memory, with serialized revision-checked saves. */
export function createCloudProjectRuntime(
  paths: IZooDesignStudioFS,
  config: () => CloudApiConfig,
  savedSceneLibraryVersion?: () => Promise<string | undefined>
) {
  const root = paths.resolve(CLOUD_MOUNT_ROOT)
  const memory = createMemoryFileSystem(paths)
  let pendingRequests = 0
  const saves = signal<ReadonlyMap<string, CloudSaveState>>(new Map())
  const projectIndex = signal<{
    owner?: string
    items: readonly RemoteProjectSummary[]
  }>({ items: [] })
  const projects = computed(() =>
    projectIndex.value.owner === config().accountId
      ? projectIndex.value.items
      : []
  )
  let activeListing:
    | {
        owner: string | undefined
        changes: Map<string, RemoteProjectSummary | null>
      }
    | undefined
  const recordListingChange = (
    owner: string | undefined,
    id: string,
    project: RemoteProjectSummary | null
  ) => {
    if (!activeListing || activeListing.owner !== owner) return
    activeListing.changes.set(id, project)
  }
  const projectListRequests = signal<
    ReadonlyMap<AbortController, string | undefined>
  >(new Map())
  const settledProjectList = signal<{
    owner: string | undefined
    status: 'loaded' | 'failed'
  }>()
  const opened = new Map<string, OpenCloudProject>()
  const scenePrefetches = new Map<RemoteProject, SavedScenePrefetch>()
  // Update checks capture these per-project counters and discard downloaded
  // snapshots if edits or acknowledged revision changes advance them.
  const projectChangeCounters = new Map<string, number>()
  // Notify subscribers when a project changes so they can adjust polling.
  const projectChangeSubscribers = new Set<(id: string) => void>()
  const polling = new Map<string, Promise<CloudProjectUpdate>>()
  const recordProjectChange = (id: string) => {
    incrementMapCounter(projectChangeCounters, id)
    for (const listener of projectChangeSubscribers) listener(id)
  }
  const pendingThumbnails = new Map<
    string,
    { bytes: Uint8Array<ArrayBuffer>; timer?: ReturnType<typeof setTimeout> }
  >()
  const clearThumbnail = (id: string) => {
    clearTimeout(pendingThumbnails.get(id)?.timer)
    pendingThumbnails.delete(id)
  }
  const opening = new Map<string, Promise<string>>()
  const reconciliationListeners = new Set<
    (root: string, files: readonly ProjectArchiveFile[]) => void
  >()
  type SnapshotObserver = {
    onRetrySaved?: (files: readonly ProjectArchiveFile[]) => void
    projectId: string
    canApply: () => boolean
    onApply: (
      files: readonly ProjectArchiveFile[],
      adoptedRemote: boolean
    ) => void
  }
  const snapshotObservers = new Set<SnapshotObserver>()
  const canAdopt = (id: string) =>
    [...snapshotObservers].every(
      (observer) => observer.projectId !== id || observer.canApply()
    )
  // Only the new session's observers require online delivery to its read-only buffers.
  const hasOfflineObserver = (id: string) =>
    isOffline() &&
    [...snapshotObservers].some((observer) => observer.projectId === id)
  const adopted = (
    id: string,
    files: readonly ProjectArchiveFile[],
    adoptedRemote = false
  ) => {
    for (const observer of snapshotObservers)
      if (observer.projectId === id) observer.onApply(files, adoptedRemote)
  }
  const listeners = new Set<(changes: readonly CloudFileChange[]) => void>()
  const ready = memory.mkdir(root, { recursive: true })
  const pathFor = (id: string) => paths.join(root, id)
  const idFor = (path: string) => {
    const relative = paths.relative(root, paths.resolve(path))
    const id = relative.match(/^[^\\/]+/)?.[0]
    if (!id || relative === '..' || relative.startsWith(`..${paths.sep}`)) {
      // eslint-disable-next-line suggest-no-throw/suggest-no-throw
      throw new Error('Path is outside cloud project storage.')
    }
    return id
  }
  const state = (id: string, value: CloudSaveState) => {
    saves.value = new Map(saves.peek()).set(id, value)
  }
  const notify = (changed: readonly CloudFileChange[]) => {
    for (const listener of listeners) listener(changed)
  }
  const collect = async (
    directory: string,
    base = directory,
    emptyDirectories: string[] = []
  ): Promise<ProjectArchiveFile[]> => {
    const result: ProjectArchiveFile[] = []
    const names = (await memory.readdir(directory)).filter(
      (name) => directory !== base || name !== CLOUD_DIRECTORIES_FILE
    )
    if (directory !== base && names.length === 0)
      emptyDirectories.push(
        paths.relative(base, directory).replaceAll('\\', '/')
      )
    for (const name of names) {
      const path = paths.join(directory, name)
      if (((await memory.stat(path)).mode & 0o170000) === 0o040000)
        result.push(...(await collect(path, base, emptyDirectories)))
      else
        result.push({
          relativePath: paths.relative(base, path).replaceAll('\\', '/'),
          data: await memory.readFile(path),
        })
    }
    if (directory === base) {
      const metadataPath = paths.join(base, CLOUD_DIRECTORIES_FILE)
      if (emptyDirectories.length) {
        const data = encodeCloudDirectories(emptyDirectories)
        await memory.writeFile(metadataPath, data)
        result.push({ relativePath: CLOUD_DIRECTORIES_FILE, data })
      } else {
        await memory.rm(metadataPath, { force: true })
      }
    }
    return result
  }
  const downloadRefresh = async (
    requestConfig: CloudApiConfig,
    id: string,
    remote: RemoteProject,
    canDownload: () => boolean = () => true,
    signal?: AbortSignal
  ) => {
    const plan = planCloudRefresh(
      opened.get(id)!.remote,
      remote,
      await collect(pathFor(id))
    )
    if (isErr(plan)) return Promise.reject(plan)
    if (!canDownload()) return
    const downloaded = plan.selected.length
      ? await downloadArchive(
          requestConfig,
          id,
          String(remote.revision ?? ''),
          plan.selected.map((file) => file.id),
          signal
        )
      : []
    const merged = plan.merge(downloaded)
    if (isErr(merged)) return Promise.reject(merged)
    return merged
  }
  const hydrate = (id: string, archive: readonly ProjectArchiveFile[]) =>
    hydrateCloudProject(memory, pathFor(id), archive)
  const acknowledge = (
    id: string,
    remote: RemoteProject,
    archive: readonly ProjectArchiveFile[],
    sceneCheckedAt?: number
  ) => {
    const project = opened.get(id)
    if (project && project.remote !== remote)
      scenePrefetches.get(project.remote)?.cancel()
    const owner = config().accountId
    opened.set(id, {
      remote,
      owner,
      baseUrl: config().baseUrl,
      sceneCheckedAt,
      acknowledgedPaths: new Set(archive.map((f) => f.relativePath)),
      queue: project?.queue ?? Promise.resolve(),
      generation: project?.generation ?? 0,
      needsReconciliation: false,
      observedRevision: remote.revision,
    })
    recordListingChange(owner, id, remote)
    projectIndex.value = {
      owner,
      items: [...projects.peek().filter((item) => item.id !== id), remote],
    }
    state(id, { state: 'saved' })
    if (project?.remote.revision !== remote.revision) recordProjectChange(id)
  }
  const reconcile = async (
    id: string,
    requestConfig: CloudApiConfig,
    submitted?: readonly ProjectArchiveFile[]
  ) => {
    const project = opened.get(id)!
    const alreadyInvalidated = project.needsReconciliation
    // A rejected retry can be an acknowledgement of our own earlier upload.
    // Keep its waiting edits valid unless the downloaded contents actually differ.
    if (!submitted && !alreadyInvalidated) project.generation += 1
    project.needsReconciliation = true
    clearThumbnail(id)
    let remote: RemoteProject
    let archive: ProjectArchiveFile[]
    try {
      remote = await api.getRemoteProject(requestConfig, id)
      archive = await downloadArchive(
        requestConfig,
        id,
        String(remote.revision ?? '')
      )
    } catch (error) {
      if (submitted && !alreadyInvalidated) project.generation += 1
      return Promise.reject(error)
    }
    if (
      config().accountId !== requestConfig.accountId ||
      opened.get(id) !== project
    )
      return Promise.reject(
        new Error('Cloud project changed during reconciliation.')
      )
    if (hasOfflineObserver(id)) return Promise.reject(offlineError())
    const submittedByPath = new Map(
      submitted?.map((file) => [file.relativePath, file.data])
    )
    const sameContents =
      submitted !== undefined &&
      archive.length === submitted.length &&
      archive.every((file) => {
        const bytes = submittedByPath.get(file.relativePath)
        return (
          bytes?.length === file.data.length &&
          bytes.every((byte, index) => byte === file.data[index])
        )
      })
    if (sameContents) {
      // Keep staged thumbnail bytes in memory too, without replacing editor source.
      await hydrate(id, archive)
      acknowledge(id, remote, archive)
      return archive
    }
    if (submitted && !alreadyInvalidated) project.generation += 1
    await hydrate(id, archive)
    acknowledge(id, remote, archive)
    adopted(id, archive, true)
    for (const listener of reconciliationListeners)
      listener(pathFor(id), archive)
    notify([{ path: pathFor(id), eventType: 'change' }])
    return archive
  }
  const commit = async (
    id: string,
    snapshot?: ProjectArchiveFile[],
    requestConfig = config(),
    reconcileOnConflict = true
  ) => {
    const project = opened.get(id)
    if (!project) return Promise.reject(new Error('Cloud project is not open.'))
    if (project.needsReconciliation) return reconcile(id, requestConfig)
    const revision = project.remote.revision
    if (
      revision === undefined ||
      revision === null ||
      String(revision) === ''
    ) {
      return Promise.reject(
        new Error('Cloud project is missing its revision; save canceled.')
      )
    }
    let archive = snapshot ?? (await collect(pathFor(id)))
    const thumbnail = pendingThumbnails.get(id)
    if (thumbnail)
      archive = [
        ...archive.filter((file) => file.relativePath !== PROJECT_IMAGE_NAME),
        { relativePath: PROJECT_IMAGE_NAME, data: thumbnail.bytes },
      ]
    const currentPaths = new Set(archive.map((f) => f.relativePath))
    let remote: RemoteProject
    try {
      remote = await api.updateRemoteProject({
        config: requestConfig,
        projectPath: pathFor(id),
        project: project.remote,
        files: archive,
        expectedRevision: String(revision),
        deletedPaths: [...project.acknowledgedPaths].filter(
          (path) => !currentPaths.has(path)
        ),
      })
    } catch (error) {
      if (
        reconcileOnConflict &&
        error instanceof api.CloudApiError &&
        error.status === 409
      )
        return reconcile(id, requestConfig, archive)
      return Promise.reject(error)
    }
    if (config().accountId !== requestConfig.accountId)
      return Promise.reject(new Error('Cloud account changed during save.'))
    if (thumbnail) {
      await memory.writeFile(
        paths.join(pathFor(id), PROJECT_IMAGE_NAME),
        thumbnail.bytes
      )
      if (pendingThumbnails.get(id) === thumbnail) clearThumbnail(id)
    }
    acknowledge(id, remote, archive)
    return archive
  }
  const enqueue = <T>(
    id: string,
    work: (previousState: CloudSaveState | undefined) => Promise<T>,
    {
      persist = true,
      reportSaveFailure = true,
      allowReconciliation = false,
      rollbackOnFailure = false,
    }: {
      persist?: boolean
      reportSaveFailure?: boolean
      allowReconciliation?: boolean
      rollbackOnFailure?: boolean
    } = {}
  ): Promise<T> => {
    if (isOffline()) return Promise.reject(offlineError())
    const project = opened.get(id)
    if (!project) return Promise.reject(new Error('Cloud project is not open.'))
    const requestConfig = config()
    if (project.owner !== requestConfig.accountId)
      return Promise.reject(
        new Error('Reload to open cloud projects after changing accounts.')
      )
    if (project.needsReconciliation && !allowReconciliation)
      return Promise.reject(
        new Error('Cloud snapshot needs reconciliation. Retry before editing.')
      )
    if (
      project.remote.access?.can_edit === false &&
      (persist || reportSaveFailure)
    ) {
      const error = new Error(
        'This project is read-only. Create an editable copy in another library.'
      )
      return Promise.reject(error)
    }
    const generation = project.generation
    pendingRequests += 1
    const result = project.queue
      .catch(() => undefined)
      .then(async () => {
        if (isOffline()) return Promise.reject(offlineError())
        if (opened.get(id)?.generation !== generation)
          return Promise.reject(
            new Error('Cloud snapshot changed; queued operation canceled.')
          )
        const previousState = saves.peek().get(id)
        if (reportSaveFailure) state(id, { state: 'saving' })
        let rollback: ProjectArchiveFile[] | undefined
        try {
          if (config().accountId !== requestConfig.accountId) {
            // eslint-disable-next-line suggest-no-throw/suggest-no-throw
            throw new Error('Cloud account changed before save.')
          }
          const snapshot = await collect(pathFor(id))
          if (rollbackOnFailure) rollback = snapshot
          const before = new Map(
            snapshot.map((file) => [file.relativePath, file.data])
          )
          if (isOffline()) {
            state(id, previousState ?? { state: 'saved' })
            return Promise.reject(offlineError())
          }
          const value = await work(previousState)
          const after = await collect(pathFor(id))
          const changes: CloudFileChange[] = []
          for (const file of after) {
            const old = before.get(file.relativePath)
            if (
              !old ||
              old.length !== file.data.length ||
              !old.every((byte, index) => byte === file.data[index])
            )
              changes.push({
                path: paths.join(pathFor(id), file.relativePath),
                eventType: old ? 'change' : 'add',
              })
            before.delete(file.relativePath)
          }
          for (const relativePath of before.keys())
            changes.push({
              path: paths.join(pathFor(id), relativePath),
              eventType: 'unlink',
            })
          if (
            persist &&
            (changes.length > 0 ||
              pendingThumbnails.has(id) ||
              previousState?.state === 'failed')
          )
            await commit(id, after, requestConfig, !rollbackOnFailure)
          rollback = undefined
          if (opened.get(id)?.generation === generation) notify(changes)
          if (saves.peek().get(id)?.state === 'saving')
            state(id, previousState ?? { state: 'saved' })
          return value
        } catch (error) {
          // Strict creates and renames must remain retryable with their original
          // source. A rejected upload must not leave their local move applied.
          if (
            rollback &&
            opened.get(id) === project &&
            project.generation === generation
          )
            await hydrate(id, rollback)
          // Strict file naming can reject a collision before any upload.
          const nameCollision = rollback && error instanceof FileAlreadyExists
          state(
            id,
            reportSaveFailure && !nameCollision
              ? { state: 'failed', error }
              : (previousState ?? { state: 'saved' })
          )
          return Promise.reject(error)
        }
      })
      .finally(() => {
        pendingRequests -= 1
      })
    project.queue = result
    return result
  }
  const flushThumbnail = (id: string) =>
    enqueue(
      id,
      async () => {
        // A preceding editor save may already have included the staged thumbnail.
        if (pendingThumbnails.has(id)) await commit(id)
      },
      { persist: false }
    )
  const deferThumbnail = (id: string) => {
    const thumbnail = pendingThumbnails.get(id)
    if (!thumbnail) return
    clearTimeout(thumbnail.timer)
    thumbnail.timer = setTimeout(() => {
      thumbnail.timer = undefined
      // Failure stays visible in saves and retains the bytes for explicit retry.
      void flushThumbnail(id).catch(() => undefined)
    }, 3_000)
  }
  const mutate = <T>(path: string, work: () => Promise<T>) => {
    const id = idFor(path)
    recordProjectChange(id)
    return enqueue(id, work)
  }
  const read = async <T>(path: string, run: () => Promise<T>): Promise<T> => {
    path = paths.resolve(path)
    if (path !== root) {
      const project = opened.get(idFor(path))
      if (project && project.owner !== config().accountId)
        return Promise.reject(
          new Error('Cloud project belongs to a different account.')
        )
    }
    return run()
  }
  function readFile(
    path: string,
    options: { encoding: 'utf-8' }
  ): Promise<string>
  function readFile(path: string, options: 'utf8'): Promise<string>
  function readFile(path: string, options?: object): Promise<Uint8Array>
  function readFile(
    path: string,
    options?: 'utf8' | object
  ): Promise<string | Uint8Array> {
    if (options) {
      return read(path, () => memory.readFile(path, 'utf8'))
    }
    return read(path, () => memory.readFile(path))
  }
  const memoryEntryExists = async (path: string) => {
    try {
      await memory.access(path, 0)
      return true
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
        return false
      return Promise.reject(error)
    }
  }
  const deletionOwner = (deletion: CloudFileDeletion) => {
    const project = opened.get(deletion.projectId)
    if (
      !project ||
      project.owner !== deletion.accountId ||
      config().accountId !== deletion.accountId
    )
      return undefined
    return project
  }
  const deletePathWithRevision = (path: string): Promise<CloudFileDeletion> => {
    const id = idFor(path)
    const relative = getContainedRelativePath(
      paths,
      pathFor(id),
      paths.resolve(path)
    )
    if (!relative)
      return Promise.reject(
        new Error('Delete a cloud project through project management.')
      )
    recordProjectChange(id)
    return enqueue(id, async (previous) => {
      const project = opened.get(id)!
      if (previous?.state === 'failed' || !project.remote.revision)
        return Promise.reject(
          new Error('Save the cloud project before deleting files.')
        )
      const stat = await memory.stat(path)
      const deletion: CloudFileDeletion = {
        projectId: id,
        revision: String(project.remote.revision),
        relativePath: relative.replaceAll('\\', '/'),
        directory: (stat.mode & 0o170000) === 0o040000,
        accountId: project.owner,
      }
      await memory.rm(path, { recursive: true })
      return deletion
    })
  }
  const replayDeletion = async (
    deletion: CloudFileDeletion,
    restore: boolean
  ) => {
    const project = deletionOwner(deletion)
    if (!project)
      return Promise.reject(
        new Error('Cloud deletion belongs to a different project or account.')
      )
    const requestConfig = config()
    const entries = await downloadDeletedCloudEntries(
      requestConfig,
      project.remote,
      deletion
    )
    if (!deletionOwner(deletion))
      return Promise.reject(
        new Error('Cloud account changed during file restoration.')
      )
    recordProjectChange(deletion.projectId)
    const result = await enqueue(deletion.projectId, async (previous) => {
      if (!deletionOwner(deletion) || previous?.state === 'failed')
        return Promise.reject(
          new Error('Save the cloud project before replaying file deletion.')
        )
      const projectRoot = pathFor(deletion.projectId)
      const target = paths.resolve(projectRoot, deletion.relativePath)
      if (!getContainedRelativePath(paths, projectRoot, target))
        return new Error('Deleted path is outside its cloud project.')
      const snapshot = await collect(projectRoot)
      const current = snapshot.filter((file) =>
        isDeletedCloudPath(deletion, file.relativePath)
      )
      const directoryFile = snapshot.find(
        (file) => file.relativePath === CLOUD_DIRECTORIES_FILE
      )
      const directories = directoryFile
        ? decodeCloudDirectories(directoryFile.data).filter((path) =>
            isDeletedCloudPath(deletion, path)
          )
        : []
      const sameDirectories =
        directories.length === entries.directories.length &&
        directories.every((path) => entries.directories.includes(path))
      const sameFiles =
        current.length === entries.files.length &&
        current.every((file) => {
          const old = entries.files.find(
            (entry) => entry.relativePath === file.relativePath
          )
          return (
            old &&
            file.data.length === old.data.length &&
            file.data.every((byte, index) => byte === old.data[index])
          )
        })
      if (restore) {
        if (await memoryEntryExists(target)) {
          if (sameFiles && sameDirectories) return
          return new Error(
            'Cannot restore: another entry now occupies the deleted path.'
          )
        }
        if (deletion.directory) await memory.mkdir(target, { recursive: true })
        for (const directory of entries.directories)
          await memory.mkdir(paths.join(projectRoot, directory), {
            recursive: true,
          })
        for (const file of entries.files) {
          const path = paths.resolve(projectRoot, file.relativePath)
          await memory.mkdir(paths.dirname(path), { recursive: true })
          await memory.writeFile(path, file.data)
        }
      } else {
        if (!(await memoryEntryExists(target))) return
        if (!sameFiles || !sameDirectories)
          return new Error(
            'Cannot redo deletion: the restored files have changed.'
          )
        await memory.rm(target, { recursive: true })
      }
    })
    if (result instanceof Error) return Promise.reject(result)
  }
  const sameProject = (source: string, destination: string) =>
    idFor(source) === idFor(destination)
  const fs: IZooDesignStudioFS = {
    ...memory,
    access: (path, flags) => read(path, () => memory.access(path, flags)),
    stat: (path, options) => read(path, () => memory.stat(path, options)),
    readFile,
    readdir: (path, options) =>
      read(path, async () =>
        paths.resolve(path) === root
          ? [...opened]
              .filter(([, project]) => project.owner === config().accountId)
              .map(([id]) => id)
          : memory.readdir(path, options)
      ),
    writeFile: (path, contents, options) => {
      const owned = new Uint8Array(contents)
      return mutate(path, () => memory.writeFile(path, owned, options))
    },
    mkdir: (path, options) => mutate(path, () => memory.mkdir(path, options)),
    rm: (path, options) =>
      paths.resolve(path) === pathFor(idFor(path))
        ? deleteProject(idFor(path))
        : mutate(path, () => memory.rm(path, options)),
    cp: (source, destination, options) =>
      read(source, () =>
        mutate(destination, async () => {
          await memory.cp(source, destination, options)
        })
      ),
    rename: (source, destination) =>
      sameProject(source, destination)
        ? mutate(source, () => memory.rename(source, destination))
        : Promise.reject(new Error('Rename cannot cross cloud projects.')),
    attach: async () => {
      await ready
    },
    detach: async () => {
      for (const request of projectListRequests.peek().keys()) request.abort()
      await Promise.allSettled([...polling.values()])
      await Promise.all(
        [...pendingThumbnails.keys()].map((id) => {
          clearTimeout(pendingThumbnails.get(id)?.timer)
          return flushThumbnail(id).catch(() => undefined)
        })
      )
      await Promise.all(
        [...opening.values()].map((request) => request.catch(() => undefined))
      )
      await Promise.all(
        [...opened.values()].map((project) =>
          project.queue.catch(() => undefined)
        )
      )
      for (const prefetch of scenePrefetches.values()) prefetch.cancel()
    },
  }
  const projectSettingsAccountChanged = (requestConfig: CloudApiConfig) => {
    const currentConfig = config()
    return (
      currentConfig.accountId !== requestConfig.accountId ||
      currentConfig.baseUrl !== requestConfig.baseUrl
    )
  }
  const withSavedScenePrefetch = async <T>(
    requestConfig: CloudApiConfig,
    id: string,
    remote: RemoteProject,
    adoptSnapshot: () => Promise<T>
  ): Promise<T> => {
    const scene = remote.scene
    if (
      !savedSceneLibraryVersion ||
      !scene ||
      !remote.entrypoint_path ||
      scene.version_id !== remote.revision
    )
      return adoptSnapshot()

    const controller = new AbortController()
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(10_000),
    ])
    let release: ReturnType<typeof setTimeout> | undefined
    const cancel = () => {
      clearTimeout(release)
      scenePrefetches.delete(remote)
      controller.abort()
    }
    const artifacts = (async () => {
      const version = await savedSceneLibraryVersion()
      if (
        signal.aborted ||
        version !== scene.kcl_lib_version ||
        projectSettingsAccountChanged(requestConfig)
      )
        return
      return api.downloadRemoteProjectScene(requestConfig, id, scene, signal)
    })()
    // The archive can outlast the optional request. Report a failure only if the view uses it.
    void artifacts.catch(() => undefined)
    scenePrefetches.set(remote, { artifacts, cancel })
    try {
      return await adoptSnapshot()
    } finally {
      // Keep completed downloads available until the archive is ready and the view can mount.
      if (opened.get(id)?.remote === remote)
        release = setTimeout(cancel, 10_000)
      else cancel()
    }
  }
  const readProjectSettingsOnce = async (
    id: string,
    requestConfig: CloudApiConfig
  ) => {
    const current = opened.get(id)
    if (current) {
      if (current.owner !== requestConfig.accountId)
        return Promise.reject(
          new Error('Cloud project belongs to a different account.')
        )
      const contents = await readFile(
        paths.join(
          pathFor(id),
          current.remote.project_toml_path ?? PROJECT_SETTINGS_FILE_NAME
        ),
        'utf8'
      )
      return { contents, revision: undefined }
    }
    const remote = await api.getRemoteProject(requestConfig, id)
    if (projectSettingsAccountChanged(requestConfig))
      return Promise.reject(
        new Error('Cloud account changed while reading project settings.')
      )
    const manifestPath = remote.project_toml_path ?? PROJECT_SETTINGS_FILE_NAME
    const manifest = remote.files?.find(
      (file) => file.relative_path === manifestPath
    )
    if (!manifest)
      return Promise.reject(
        new Error('Cloud project settings file is missing.')
      )
    const revision = String(remote.revision ?? '')
    const files = await downloadArchive(requestConfig, id, revision, [
      manifest.id,
    ])
    if (projectSettingsAccountChanged(requestConfig))
      return Promise.reject(
        new Error('Cloud account changed while reading project settings.')
      )
    const settings = files.find((file) => file.relativePath === manifestPath)
    if (!settings)
      return Promise.reject(
        new Error('Cloud project settings were not included in the download.')
      )
    return {
      contents: new TextDecoder().decode(settings.data),
      revision,
    }
  }
  const readProjectSettings = async (id: string) => {
    const requestConfig = config()
    try {
      return await readProjectSettingsOnce(id, requestConfig)
    } catch (error) {
      if (
        !(error instanceof api.CloudApiError) ||
        (error.status !== 429 && (error.status < 500 || error.status >= 600))
      )
        return Promise.reject(error)

      // The drawer can finish discovery before another catalog update would trigger a retry.
      const retryAfter =
        error.retryAfterMs ?? (error.status === 429 ? 1_000 : 0)
      if (retryAfter > 0)
        await new Promise((resolve) => setTimeout(resolve, retryAfter))
      if (projectSettingsAccountChanged(requestConfig))
        return Promise.reject(
          new Error('Cloud account changed while reading project settings.')
        )
      return readProjectSettingsOnce(id, requestConfig)
    }
  }
  const openProject = (id: string): Promise<string> => {
    const existing = opened.get(id)
    if (existing)
      return existing.owner === config().accountId
        ? Promise.resolve(pathFor(id))
        : Promise.reject(
            new Error('Reload to open cloud projects after changing accounts.')
          )
    const pending = opening.get(id)
    if (pending) return pending
    const requestConfig = config()
    const result = (async () => {
      await ready
      const remote = await api.getRemoteProject(requestConfig, id, {
        includeScene: true,
      })
      const sceneCheckedAt = Date.now()
      return withSavedScenePrefetch(requestConfig, id, remote, async () => {
        const archive = await downloadArchive(
          requestConfig,
          id,
          String(remote.revision ?? '')
        )
        if (projectSettingsAccountChanged(requestConfig))
          return Promise.reject(
            new Error('Cloud account changed while opening project.')
          )
        await hydrate(id, archive)
        acknowledge(id, remote, archive, sceneCheckedAt)
        return pathFor(id)
      })
    })().finally(() => opening.delete(id))
    opening.set(id, result)
    return result
  }
  const savedSceneFor = (id: string, source: string) => {
    const project = opened.get(id)
    const requestConfig = config()
    const change = projectChangeCounters.get(id)
    const relative = getContainedRelativePath(paths, pathFor(id), source)
    const revision = project?.remote.revision
    if (
      !project ||
      typeof revision !== 'string' ||
      !relative ||
      relative.replaceAll('\\', '/') !== project.remote.entrypoint_path ||
      (!project.remote.scene &&
        project.sceneCheckedAt !== undefined &&
        Date.now() - project.sceneCheckedAt < 5_000)
    )
      return
    const isCurrent = () =>
      opened.get(id) === project &&
      project.remote.revision === revision &&
      project.owner === requestConfig.accountId &&
      project.baseUrl === requestConfig.baseUrl &&
      !projectSettingsAccountChanged(requestConfig) &&
      projectChangeCounters.get(id) === change &&
      !project.needsReconciliation &&
      saves.peek().get(id)?.state === 'saved' &&
      canAdopt(id)
    if (!isCurrent()) return

    return {
      isCurrent,
      async load(kclLibraryVersion: string, signal: AbortSignal) {
        if (!isCurrent() || signal.aborted) return
        let scene = project.remote.scene
        if (!scene) {
          // Generation may complete after the source snapshot was opened.
          const detail = await api.getRemoteProjectVersion(
            requestConfig,
            project.remote,
            revision,
            { includeScene: true, signal }
          )
          if (!isCurrent() || signal.aborted) return
          scene = detail.scene
          project.sceneCheckedAt = Date.now()
          project.remote = { ...project.remote, scene }
        }
        if (
          !scene ||
          scene.version_id !== revision ||
          scene.kcl_lib_version !== kclLibraryVersion
        )
          return
        const prefetch = scenePrefetches.get(project.remote)
        const prefetched = prefetch ? await prefetch.artifacts : undefined
        if (!isCurrent() || signal.aborted) return
        const artifacts =
          prefetched ??
          (await api.downloadRemoteProjectScene(
            requestConfig,
            id,
            scene,
            signal
          ))
        if (isCurrent() && !signal.aborted)
          return { ...artifacts, filenames: scene.filenames }
      },
    }
  }
  const updateOpenedMembership = (
    id: string,
    remote: RemoteProject,
    requestConfig: CloudApiConfig
  ) => {
    const project = opened.get(id)
    const currentConfig = config()
    if (
      project &&
      project.owner === requestConfig.accountId &&
      currentConfig.accountId === requestConfig.accountId &&
      currentConfig.baseUrl === requestConfig.baseUrl
    ) {
      project.remote = {
        ...project.remote,
        library_id: remote.library_id,
        access: remote.access ?? project.remote.access,
      }
    }
  }
  const changeProjectLibrary = async (
    id: string,
    libraryId: string | undefined,
    expectedRevision: string
  ) => {
    if (isOffline()) return Promise.reject(offlineError())
    const requestConfig = config()
    const remote = await api.updateRemoteProjectLibrary(
      requestConfig,
      id,
      libraryId,
      expectedRevision
    )
    updateOpenedMembership(id, remote, requestConfig)
  }
  const transferProjectToOrganization = async (id: string) => {
    if (isOffline()) return Promise.reject(offlineError())
    const requestConfig = config()
    const remote = await api.transferRemoteProjectToOrganization(
      requestConfig,
      id
    )
    updateOpenedMembership(id, remote, requestConfig)
    return remote
  }
  const transferProjectToPersonal = async (
    id: string,
    needsRevision: boolean
  ) => {
    if (isOffline()) return Promise.reject(offlineError())
    const requestConfig = config()
    await api.transferRemoteProjectToPersonal(requestConfig, id)
    if (!needsRevision && !opened.has(id)) return
    const remote = await api
      .getRemoteProject(requestConfig, id)
      .catch(reportRejection)
    if (remote) updateOpenedMembership(id, remote, requestConfig)
    return remote
  }
  const deleteProject = async (id: string) => {
    if (isOffline()) return Promise.reject(offlineError())
    const requestConfig = config()
    const project = opened.get(id)
    if (project && project.owner !== requestConfig.accountId)
      return Promise.reject(
        new Error('Cloud project belongs to a different account.')
      )
    // A delayed preview must not race the project's deletion request.
    clearTimeout(pendingThumbnails.get(id)?.timer)
    await project?.queue.catch(() => undefined)
    if (isOffline()) return Promise.reject(offlineError())
    if (config().accountId !== requestConfig.accountId)
      return Promise.reject(new Error('Cloud account changed before deletion.'))
    await api.deleteRemoteProject(requestConfig, id)
    if (config().accountId !== requestConfig.accountId)
      return Promise.reject(new Error('Cloud account changed during deletion.'))
    // Releasing an in-memory mount cannot remove any historical disk mirror.
    if (opened.has(id))
      await memory.rm(pathFor(id), { recursive: true, force: true })
    clearThumbnail(id)
    opened.delete(id)
    projectChangeCounters.delete(id)
    const remainingSaves = new Map(saves.peek())
    remainingSaves.delete(id)
    saves.value = remainingSaves
    recordListingChange(requestConfig.accountId, id, null)
    projectIndex.value = {
      owner: requestConfig.accountId,
      items: projects.peek().filter((project) => project.id !== id),
    }
    notify([{ path: pathFor(id), eventType: 'unlinkDir' }])
  }
  const createProject = async (
    title: string,
    archive: readonly ProjectArchiveFile[],
    { defaultFile, ...options }: CreateProjectOptions = {}
  ) => {
    if (isOffline()) return Promise.reject(offlineError())
    const requestConfig = { ...config() }
    await ready
    if (config().accountId !== requestConfig.accountId)
      return Promise.reject(new Error('Cloud account changed during creation.'))
    const filesWithTitle = withUpdatedProjectTomlInArchiveFiles(
      [...archive],
      (contents) =>
        prepareProjectTomlForDuplication(contents, title, v4(), defaultFile)
    )
    if (filesWithTitle instanceof Error) return Promise.reject(filesWithTitle)
    if (isOffline()) return Promise.reject(offlineError())
    const remote = await api.createRemoteProject(
      requestConfig,
      title,
      filesWithTitle,
      options
    )
    if (config().accountId !== requestConfig.accountId)
      return Promise.reject(new Error('Cloud account changed during creation.'))
    await hydrate(remote.id, filesWithTitle)
    acknowledge(remote.id, remote, filesWithTitle)
    return { id: remote.id, path: pathFor(remote.id) }
  }
  return {
    ...fs,
    root,
    projects,
    savedSceneFor,
    projectsLoading: computed(() => {
      const account = config().accountId
      return [...projectListRequests.value.values()].some(
        (owner) => owner === account
      )
    }),
    projectListStatus: computed(() => {
      const settled = settledProjectList.value
      return settled && settled.owner === config().accountId
        ? settled.status
        : 'unloaded'
    }),
    listProjects: async () => {
      const requestConfig = config()
      const owner = requestConfig.accountId
      const controller = new AbortController()
      const requests = new Map(projectListRequests.peek())
      for (const [request, requestOwner] of requests)
        if (requestOwner !== owner) request.abort()
      const listing = {
        owner,
        changes: new Map<string, RemoteProjectSummary | null>(),
      }
      activeListing = listing
      requests.set(controller, owner)
      projectListRequests.value = requests
      const isCurrent = () =>
        activeListing === listing &&
        owner === config().accountId &&
        !controller.signal.aborted
      try {
        const result = await api.listRemoteProjects(requestConfig, {
          signal: controller.signal,
          onPage: (page) => {
            if (!isCurrent()) return
            const visible = projects.peek()
            const inventory = new Map(
              visible.map((project) => [project.id, project])
            )
            // Keep known projects until a complete refresh can reconcile them.
            for (const project of page) {
              if (
                !inventory.has(project.id) &&
                !listing.changes.has(project.id)
              )
                inventory.set(project.id, project)
            }
            if (inventory.size !== visible.length)
              projectIndex.value = { owner, items: [...inventory.values()] }
          },
        })
        if (isCurrent()) {
          const inventory = new Map(
            result.map((project) => [project.id, project])
          )
          // Opening or changing a ready project can finish before later pages arrive.
          for (const [id, project] of listing.changes) {
            if (project === null) inventory.delete(id)
            else inventory.set(id, project)
          }
          batch(() => {
            projectIndex.value = { owner, items: [...inventory.values()] }
            settledProjectList.value = { owner, status: 'loaded' }
          })
        }
        return result
      } catch (error) {
        if (isCurrent()) settledProjectList.value = { owner, status: 'failed' }
        return Promise.reject(error)
      } finally {
        if (activeListing === listing) activeListing = undefined
        const requests = new Map(projectListRequests.peek())
        requests.delete(controller)
        projectListRequests.value = requests
      }
    },
    exists: async (id: string) => {
      try {
        await api.getRemoteProject(config(), id)
        return true
      } catch (error) {
        if (error instanceof api.CloudApiError && error.status === 404)
          return false
        return Promise.reject(error)
      }
    },
    getProjectSharingInfo: async (id: string, signal: AbortSignal) => {
      const requestConfig = config()
      const project = await api.getRemoteProject(requestConfig, id, { signal })
      if (requestConfig.accountId === config().accountId)
        return { access: project.access, libraryId: project.library_id }
    },
    checkThumbnailPreview: async (project: RemoteProjectSummary) => {
      const requestConfig = config()
      const remote = await api.getRemoteProject(requestConfig, project.id, {
        signal: AbortSignal.timeout(10_000),
      })
      if (requestConfig.accountId !== config().accountId) return false
      const current = projects.peek().find((item) => item.id === project.id)
      if (
        !current ||
        current.revision !== project.revision ||
        remote.revision !== project.revision
      )
        return false
      if (current.preview_status !== remote.preview_status) {
        projectIndex.value = {
          owner: requestConfig.accountId,
          items: projects
            .peek()
            .map((item) =>
              item.id === project.id
                ? { ...item, preview_status: remote.preview_status }
                : item
            ),
        }
      }
      return remote.preview_status === 'pending'
    },
    thumbnail: (project: RemoteProjectSummary) =>
      api.getRemoteProjectThumbnailUrl(config(), project),
    pathFor,
    idFor,
    captureMutationGuard: (targets: readonly string[]) => {
      const submittedOffline = isOffline()
      const generations = targets.map((path) => {
        const id = idFor(path)
        return {
          id,
          generation: opened.get(id)?.generation,
          reconciling: opened.get(id)?.needsReconciliation,
        }
      })
      return () =>
        submittedOffline || isOffline()
          ? offlineError()
          : generations.some(
                ({ id, generation, reconciling }) =>
                  reconciling || opened.get(id)?.generation !== generation
              )
            ? new Error('Cloud snapshot changed; queued operation canceled.')
            : undefined
    },
    saves: computed(
      () =>
        new Map(
          [...saves.value].filter(
            ([id]) => opened.get(id)?.owner === config().accountId
          )
        )
    ),
    savedRevision: (id: string) => {
      const project = opened.get(id)
      if (
        !project ||
        project.owner !== config().accountId ||
        isOffline() ||
        pendingRequests ||
        project.needsReconciliation ||
        !canAdopt(id) ||
        saves.peek().get(id)?.state !== 'saved' ||
        !project.remote.revision
      )
        return
      return String(project.remote.revision)
    },
    isReadOnlyProject: (id: string) =>
      opened.get(id)?.remote.access?.can_edit === false,
    peekSavedText: (path: string) => {
      const id = idFor(path)
      const project = opened.get(id)
      if (
        !project ||
        project.owner !== config().accountId ||
        project.needsReconciliation ||
        saves.peek().get(id)?.state !== 'saved'
      )
        return
      return memory.peekText(path)
    },
    stageThumbnail: async (path: string, bytes: Uint8Array) => {
      if (isOffline()) return
      const id = idFor(path)
      const project = opened.get(id)
      if (!project || project.owner !== config().accountId)
        return Promise.reject(
          new Error('Cloud project is not open for this account.')
        )
      if (project.remote.access?.can_edit === false) return
      if (project.needsReconciliation)
        return Promise.reject(new Error('Cloud snapshot is being reconciled.'))
      clearThumbnail(id)
      pendingThumbnails.set(id, { bytes: new Uint8Array(bytes) })
      deferThumbnail(id)
    },
    editorChanged: (path: string) => {
      const id = idFor(path)
      recordProjectChange(id)
      deferThumbnail(id)
    },
    subscribeProjectChanges: (listener: (id: string) => void) =>
      subscribeToSet(projectChangeSubscribers, listener),
    pending: () => pendingRequests,
    /** Sessions veto background adoption while dirty and apply downloaded bytes synchronously. */
    watchSnapshots: (observer: SnapshotObserver) => {
      snapshotObservers.add(observer)
      return () => {
        snapshotObservers.delete(observer)
      }
    },
    subscribeReconciled: (
      listener: (root: string, files: readonly ProjectArchiveFile[]) => void
    ) => subscribeToSet(reconciliationListeners, listener),
    subscribe: (listener: (changes: readonly CloudFileChange[]) => void) =>
      subscribeToSet(listeners, listener),
    openProject,
    readProjectSettings,
    checkForUpdates: (
      id: string,
      canApply: () => boolean,
      visit?: AbortSignal
    ): Promise<CloudProjectUpdate> => {
      const pending = polling.get(id)
      if (pending) return pending
      const requestConfig = config()
      const project = opened.get(id)
      if (!project || project.owner !== requestConfig.accountId)
        return Promise.reject(
          new Error('Cloud project is not open for this account.')
        )
      const startingRevision = project.remote.revision
      const changeCounter = projectChangeCounters.get(id)
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), 60_000)
      // A returning Tab needs its own check even if the previous visit is still loading.
      const cancel = () => {
        polling.delete(id)
        controller.abort()
      }
      visit?.addEventListener('abort', cancel, { once: true })
      const current = () =>
        !visit?.aborted &&
        config().accountId === requestConfig.accountId &&
        opened.has(id)
      const unchanged: CloudProjectUpdate = { changed: false, refreshed: false }
      const request = (async (): Promise<CloudProjectUpdate> => {
        const remote = await api.getRemoteProject(requestConfig, id, {
          signal: controller.signal,
        })
        if (!current()) return unchanged
        const activeProject = opened.get(id)!
        // A push refresh or local save can finish while metadata is in flight.
        if (activeProject.remote.revision !== startingRevision) return unchanged
        const changed = remote.revision !== activeProject.observedRevision
        activeProject.observedRevision = remote.revision
        if (remote.revision === activeProject.remote.revision)
          return { changed, refreshed: false }
        if (!remote.revision) return { changed, refreshed: false }
        const safe = () =>
          current() &&
          !hasOfflineObserver(id) &&
          canApply() &&
          canAdopt(id) &&
          projectChangeCounters.get(id) === changeCounter &&
          saves.peek().get(id)?.state === 'saved' &&
          !opened.get(id)?.needsReconciliation
        if (!safe()) return { changed, refreshed: false }
        // Download without holding the mutation queue so slow networks cannot
        // block local saves. Activity invalidates the snapshot before commit.
        const archive = await downloadRefresh(
          requestConfig,
          id,
          remote,
          safe,
          controller.signal
        )
        if (!archive || !safe()) return { changed, refreshed: false }
        let refreshed = false
        await enqueue(
          id,
          async (previousState) => {
            if (previousState?.state === 'failed' || !safe()) return
            clearThumbnail(id)
            await hydrate(id, archive)
            acknowledge(id, remote, archive)
            adopted(id, archive)
            refreshed = true
          },
          { persist: false, reportSaveFailure: false }
        )
        return { changed, refreshed }
      })().finally(() => {
        clearTimeout(timeout)
        visit?.removeEventListener('abort', cancel)
        if (polling.get(id) === request) polling.delete(id)
      })
      polling.set(id, request)
      return request
    },
    refreshProject: async (
      id: string,
      isCurrent: () => boolean = () => true,
      revision?: string
    ) => {
      // A first open already downloads the current snapshot.
      if (!opened.has(id)) {
        await openProject(id)
        return
      }
      return enqueue(
        id,
        async (previousState) => {
          if (!isCurrent()) return
          if (!canAdopt(id))
            return Promise.reject(
              new Error('Cloud refresh postponed to preserve unsaved edits.')
            )
          if (previousState?.state === 'failed')
            return Promise.reject(
              new Error(
                'Cloud refresh skipped to preserve unsaved changes. Retry saving before refreshing.'
              )
            )
          if (
            revision !== undefined &&
            String(opened.get(id)?.remote.revision) === revision
          )
            return
          const requestConfig = config()
          const remote =
            revision === undefined
              ? await api.getRemoteProject(requestConfig, id, {
                  includeScene: true,
                })
              : await api.getRemoteProjectVersion(
                  requestConfig,
                  opened.get(id)!.remote,
                  revision,
                  { includeScene: true }
                )
          const sceneCheckedAt = Date.now()
          return withSavedScenePrefetch(requestConfig, id, remote, async () => {
            const archive = await downloadRefresh(requestConfig, id, remote)
            if (projectSettingsAccountChanged(requestConfig))
              return Promise.reject(
                new Error('Cloud account changed during refresh.')
              )
            if (
              !archive ||
              !isCurrent() ||
              !canAdopt(id) ||
              hasOfflineObserver(id)
            )
              return
            clearThumbnail(id)
            await hydrate(id, archive)
            acknowledge(id, remote, archive, sceneCheckedAt)
            adopted(id, archive)
          })
        },
        { persist: false, reportSaveFailure: false }
      )
    },
    deleteProject,
    changeProjectLibrary,
    transferProjectToOrganization,
    transferProjectToPersonal,
    createProject: async (
      title: string,
      archive: readonly ProjectArchiveFile[],
      options: CreateProjectOptions = {}
    ) => {
      const result = await createProject(title, archive, options)
      notify([{ path: result.path, eventType: 'addDir' }])
      return result
    },
    renameProject: async (id: string, title: string) => {
      await openProject(id)
      await enqueue(id, async () => {
        const archive = withProjectTitleInArchiveFiles(
          await collect(pathFor(id)),
          title
        )
        await hydrate(id, archive)
      })
    },
    duplicateProject: async (id: string, title: string) => {
      await openProject(id)
      await opened.get(id)?.queue.catch(() => undefined)
      return createProject(title, await collect(pathFor(id)), {
        libraryId: opened.get(id)?.remote.library_id,
      })
    },
    batch: <T>(
      path: string,
      run: (backing: IZooDesignStudioFS) => Promise<T>,
      options: { rollbackOnFailure?: boolean } = {}
    ) => {
      const id = idFor(path)
      recordProjectChange(id)
      return enqueue(id, () => run(memory), options)
    },
    retry: (id: string) =>
      enqueue(
        id,
        async (previous) => {
          if (
            previous?.state === 'failed' ||
            opened.get(id)?.needsReconciliation
          ) {
            const observers = [...snapshotObservers].filter(
              (observer) => observer.projectId === id && observer.onRetrySaved
            )
            const files = await commit(id)
            for (const observer of observers)
              if (snapshotObservers.has(observer))
                observer.onRetrySaved?.(files)
          }
        },
        { persist: false, allowReconciliation: true }
      ),
    deletePathWithRevision,
    restoreDeletedPath: (deletion: CloudFileDeletion) =>
      replayDeletion(deletion, true),
    redoPathDeletion: (deletion: CloudFileDeletion) =>
      replayDeletion(deletion, false),
    snapshot: async (id: string) => {
      await openProject(id)
      return collect(pathFor(id))
    },
    withProject: async <T>(
      id: string,
      run: (snapshot: {
        remote: RemoteProject
        backing: IZooDesignStudioFS
        deletedPaths: string[]
        acknowledge: () => Promise<void>
      }) => Promise<T>
    ) => {
      await openProject(id)
      return enqueue(
        id,
        async () => {
          const project = opened.get(id)!
          const archive = await collect(pathFor(id))
          const owner = config().accountId
          const currentPaths = new Set(archive.map((file) => file.relativePath))
          return run({
            remote: project.remote,
            backing: memory,
            deletedPaths: [...project.acknowledgedPaths].filter(
              (path) => !currentPaths.has(path)
            ),
            acknowledge: async () => {
              const remote = await api.getRemoteProject(config(), id)
              if (config().accountId !== owner) {
                // eslint-disable-next-line suggest-no-throw/suggest-no-throw
                throw new Error(
                  'Cloud account changed during project operation.'
                )
              }
              acknowledge(id, remote, archive)
            },
          })
        },
        { persist: false }
      )
    },
  }
}

export type CloudFileSystem = ReturnType<typeof createCloudProjectRuntime>
