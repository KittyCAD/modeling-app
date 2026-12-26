import { computed, effect } from '@preact/signals-core'
import {
  type CreateWorkspace,
  historyTools,
  type RunHistoryQuery,
} from '@src/lib/cloudProjects/historyTools'
import { cloudRevisionLabel } from '@src/lib/cloudProjects/revisionLabel'
import { hydrateCloudProject } from '@src/lib/cloudProjects/runtime'
import {
  downloadRemoteProjectArchive,
  getRemoteProjectVersion,
  listRemoteProjects,
  listRemoteProjectVersions,
} from '@src/lib/cloudProjects/runtime/api'
import { parseProjectArchive } from '@src/lib/cloudProjects/runtime/archive'
import type { CloudApiConfig } from '@src/lib/cloudProjects/runtime/types'
import { createFileOperationsScheduler } from '@src/lib/fileSystem/scheduler'
import type { IZooDesignStudioFS } from '@src/lib/fs-zds/interface'
import { createMemoryFileSystem } from '@src/lib/fs-zds/memory'
import { reportRejection } from '@src/lib/trap'

/** A saved version must never share the live project's writable mount or save queue. */
export function createCloudVersions(
  paths: IZooDesignStudioFS,
  config: () => CloudApiConfig,
  create: CreateWorkspace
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

  // A retained Tab can outlive the sign-in that authorized its download.
  let owner = new AbortController()
  let stop: (() => void) | undefined
  function observeOwner() {
    let account = config().accountId
    return effect(() => {
      const next = config().accountId
      if (next === account) {
        return
      }
      account = next
      const previous = owner
      owner = new AbortController()
      previous.abort()
    })
  }

  // Bind queries to the session that created the view. Even signing back
  // in as the same user must not reactivate an abandoned request.
  function queries() {
    stop ??= observeOwner()
    const lifetime = owner.signal
    const account = config().accountId
    const run: RunHistoryQuery = async (signal, query) => {
      const session = config()
      const bound = AbortSignal.any([signal, lifetime])
      bound.throwIfAborted()
      if (!session.enabled || !session.token || session.accountId !== account) {
        return Promise.reject(new Error('Sign in again to access history.'))
      }
      const result = await query(session, bound)
      bound.throwIfAborted()
      return result
    }
    return {
      projects: (signal: AbortSignal) =>
        run(signal, async (session, bound) =>
          (await listRemoteProjects(session, { signal: bound })).map((p) => ({
            id: p.id,
            title: p.title || 'Untitled',
            updated: p.updated_at,
          }))
        ),
      list: (
        projectId: string,
        cursor: string | undefined,
        signal: AbortSignal
      ) =>
        run(signal, (session, bound) =>
          listRemoteProjectVersions(session, projectId, cursor, bound)
        ),
      tools: (projectId: string) => historyTools(projectId, run, create),
    }
  }

  async function open(
    projectId: string,
    versionId: string,
    signal: AbortSignal
  ) {
    stop ??= observeOwner()
    const session = config()
    const lifetime = owner.signal
    signal = AbortSignal.any([signal, lifetime])
    signal.throwIfAborted()
    const version = await getRemoteProjectVersion(
      session,
      { id: projectId },
      versionId,
      signal
    )
    signal.throwIfAborted()
    if (version.revision !== versionId) {
      return Promise.reject(new Error('The requested version is unavailable.'))
    }
    const archive = await downloadRemoteProjectArchive(
      session,
      projectId,
      versionId,
      undefined,
      signal
    )
    signal.throwIfAborted()
    const files = await parseProjectArchive(archive)
    signal.throwIfAborted()
    const path = paths.join(root, crypto.randomUUID())
    let released = false
    const release = () => {
      if (released) {
        return
      }
      released = true
      lifetime.removeEventListener('abort', release)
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
    lifetime.addEventListener('abort', release, { once: true })
    return {
      signal: lifetime,
      caseSensitive: true,
      label: cloudRevisionLabel(versionId),
      path,
      title: version.title,
      defaultFile: version.entrypoint_path,
      release,
    }
  }

  return {
    mount,
    dispose: () => {
      stop?.()
      owner.abort()
      return scheduler.dispose()
    },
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
      ) => queries().list(projectId, cursor, signal),
      queries,
      open,
    },
  }
}
