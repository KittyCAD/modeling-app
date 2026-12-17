import { computed } from '@preact/signals-core'
import { hydrateCloudProject } from '@src/lib/cloudProjects/runtime'
import {
  downloadRemoteProjectArchive,
  getRemoteProjectVersion,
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
  config: () => CloudApiConfig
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
    signal: AbortSignal
  ) {
    const session = config()
    signal.throwIfAborted()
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
    return {
      path,
      title: version.title,
      defaultFile: version.entrypoint_path,
      release,
    }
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
