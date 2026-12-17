import { computed } from '@preact/signals-core'
import { PUBLISHED_VERSION } from '@src/lib/constants'
import {
  type createCloudProjectRuntime,
  hydrateCloudProject,
} from '@src/lib/cloudProjects/runtime'
import {
  CloudApiError,
  downloadRemoteProjectArchive,
  getRemoteProject,
  getRemoteProjectVersion,
  listRemoteProjectVersions,
} from '@src/lib/cloudProjects/runtime/api'
import { parseProjectArchive } from '@src/lib/cloudProjects/runtime/archive'
import type {
  CloudApiConfig,
  ProjectArchiveFile,
} from '@src/lib/cloudProjects/runtime/types'
import { createFileOperationsScheduler } from '@src/lib/fileSystem/scheduler'
import type { IZooDesignStudioFS } from '@src/lib/fs-zds/interface'
import { createMemoryFileSystem } from '@src/lib/fs-zds/memory'
import { isErr, reportRejection } from '@src/lib/trap'

/** A saved version must never share the live project's writable mount or save queue. */
export function createCloudVersions(
  paths: IZooDesignStudioFS,
  config: () => CloudApiConfig,
  live: Pick<
    ReturnType<typeof createCloudProjectRuntime>,
    'saves' | 'savedRevision'
  >
) {
  const root = paths.resolve('/__zoo_project_versions__')
  const memory = createMemoryFileSystem(paths)
  const scheduler = createFileOperationsScheduler(memory, {
    pathLockKey: (path) => path,
    atomicFileReads: true,
    captureMutationGuard: () => () =>
      new Error('Saved versions are read-only.'),
  })
  const mount = {
    root,
    operations: { ...scheduler.operations, canReadWrite: async () => false },
  }

  async function open(
    projectId: string,
    versionId: string,
    signal: AbortSignal,
    username?: string
  ) {
    signal.throwIfAborted()
    if (versionId === PUBLISHED_VERSION)
      return openPublished(projectId, username, signal)
    const session = config()
    const version = await getRemoteProjectVersion(
      session,
      { id: projectId },
      versionId,
      signal
    )
    signal.throwIfAborted()
    if (version.revision !== versionId)
      return Promise.reject(new Error('The requested version is unavailable.'))
    const archive = await downloadRemoteProjectArchive(
      session,
      projectId,
      versionId,
      undefined,
      signal
    )
    signal.throwIfAborted()
    const files = await parseProjectArchive(archive)
    return {
      ...(await mountSnapshot(session, signal, files)),
      title: version.title,
      defaultFile: version.entrypoint_path,
      canOpenWorkingCopy: false,
    }
  }

  async function openPublished(
    projectId: string,
    username: string | undefined,
    signal: AbortSignal
  ) {
    const session = config()
    const { getPublishedProjectInfo, downloadProjectById } = await import(
      '@src/lib/cloudProjects/runtime/project'
    )
    const info = await getPublishedProjectInfo(projectId, signal)
    if (isErr(info)) return Promise.reject(info)
    signal.throwIfAborted()
    let canOpenWorkingCopy = false
    if (username && info.author === username && session.accountId) {
      const current = await getRemoteProject(session, projectId, signal).catch(
        (error: unknown) => {
          if (
            error instanceof CloudApiError &&
            [403, 404].includes(error.status)
          )
            return
          return Promise.reject(error)
        }
      )
      signal.throwIfAborted()
      canOpenWorkingCopy = current?.access?.can_edit === true
      if (
        canOpenWorkingCopy &&
        current?.revision &&
        current.publication?.last_published_version_id === current.revision &&
        !current.publication.has_unpublished_changes &&
        (!live.saves.peek().has(projectId) ||
          live.savedRevision(projectId) === current.revision) &&
        session.accountId === config().accountId
      )
        return 'current' as const
    }
    const download = await downloadProjectById(projectId, signal)
    if (isErr(download)) return Promise.reject(download)
    const files = download.files.map((file) => ({
      relativePath: file.requestedFileName,
      data: file.requestedData,
    }))
    return {
      ...(await mountSnapshot(session, signal, files)),
      title: info.title,
      defaultFile: download.entrypointFilePath,
      canOpenWorkingCopy,
    }
  }

  async function mountSnapshot(
    session: CloudApiConfig,
    signal: AbortSignal,
    files: ProjectArchiveFile[]
  ) {
    signal.throwIfAborted()
    const path = paths.join(root, crypto.randomUUID())
    const release = () => {
      void memory
        .rm(path, { recursive: true, force: true })
        .catch(reportRejection)
    }
    try {
      await hydrateCloudProject(memory, path, files)
      signal.throwIfAborted()
    } catch (error) {
      release()
      return Promise.reject(error)
    }
    if (session.accountId !== config().accountId) {
      release()
      return Promise.reject(
        new Error('The cloud account changed while opening this version.')
      )
    }
    return { path, release }
  }

  return {
    mount,
    dispose: scheduler.dispose,
    versions: {
      accountId: computed(() => {
        // Cloud storage uses the token as a temporary owner until the profile loads.
        const { accountId, token } = config()
        return accountId === token ? undefined : accountId
      }),
      list: (
        projectId: string,
        cursor: string | undefined,
        signal: AbortSignal
      ) => listRemoteProjectVersions(config(), projectId, cursor, signal),
      open,
    },
  }
}
