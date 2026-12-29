import { cloudRevisionLabel } from '@src/lib/cloudProjects/revisionLabel'
import { computed, effect } from '@preact/signals-core'
import { hydrateCloudProject } from '@src/lib/cloudProjects/runtime'
import {
  downloadRemoteProjectArchive,
  getRemoteProjectVersion,
  listRemoteProjectVersions,
} from '@src/lib/cloudProjects/runtime/api'
import { parseProjectArchive } from '@src/lib/cloudProjects/runtime/archive'
import type { CloudApiConfig } from '@src/lib/cloudProjects/runtime/types'
import type { IZooDesignStudioFS } from '@src/lib/fs-zds/interface'
import { createVersionMount } from '@src/lib/versionControl/versionMount'

export function createCloudVersions(
  paths: IZooDesignStudioFS,
  config: () => CloudApiConfig
) {
  const snapshots = createVersionMount(paths, '/__zoo_project_versions__')

  // A retained Tab can outlive the sign-in that authorized its download.
  let owner = new AbortController()
  let stop: (() => void) | undefined
  function observeOwner() {
    let account = config().accountId
    return effect(() => {
      const next = config().accountId
      if (next === account) return
      account = next
      const previous = owner
      owner = new AbortController()
      previous.abort()
    })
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
    const snapshot = await snapshots.open(signal, lifetime, (memory, path) =>
      hydrateCloudProject(memory, path, files)
    )
    if (session.accountId !== config().accountId) {
      snapshot.release()
      return Promise.reject(
        new Error('The cloud account changed while opening this version.')
      )
    }
    return {
      ...snapshot,
      label: cloudRevisionLabel(versionId),
      title: version.title,
      defaultFile: version.entrypoint_path,
    }
  }

  return {
    mount: snapshots.mount,
    dispose: () => {
      stop?.()
      owner.abort()
      return snapshots.dispose()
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
      ) => listRemoteProjectVersions(config(), projectId, cursor, signal),
      open,
    },
  }
}
