import { cloudRevisionLabel } from '@src/lib/cloudProjects/revisionLabel'
import { computed, effect } from '@preact/signals-core'
import { AQUARIUM_VERSION } from '@src/lib/constants'
import { hydrateCloudProject } from '@src/lib/cloudProjects/runtime'
import {
  downloadRemoteProjectArchive,
  getRemoteProjectVersion,
  listRemoteProjectVersions,
} from '@src/lib/cloudProjects/runtime/api'
import { parseProjectArchive } from '@src/lib/cloudProjects/runtime/archive'
import type { CloudApiConfig } from '@src/lib/cloudProjects/runtime/types'
import type { IZooDesignStudioFS } from '@src/lib/fs-zds/interface'
import { isErr } from '@src/lib/trap'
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

  async function downloadSaved(
    session: CloudApiConfig,
    projectId: string,
    versionId: string,
    signal: AbortSignal
  ) {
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
      files,
      label: cloudRevisionLabel(versionId),
      title: version.title,
      defaultFile: version.entrypoint_path,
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
    const { files, ...metadata } =
      versionId === AQUARIUM_VERSION
        ? await downloadPublished(projectId, signal)
        : await downloadSaved(session, projectId, versionId, signal)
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
    return { ...snapshot, ...metadata }
  }

  async function downloadPublished(projectId: string, signal: AbortSignal) {
    const { getProjectNameById, downloadProjectById } = await import(
      '@src/lib/cloudProjects/runtime/project'
    )
    const title = await getProjectNameById(projectId, signal)
    if (isErr(title)) return Promise.reject(title)
    signal.throwIfAborted()
    const download = await downloadProjectById(projectId, signal)
    if (isErr(download)) return Promise.reject(download)
    const files = download.files.map((file) => ({
      relativePath: file.requestedFileName,
      data: file.requestedData,
    }))
    return {
      files,
      label: AQUARIUM_VERSION,
      title,
      defaultFile: download.entrypointFilePath,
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
