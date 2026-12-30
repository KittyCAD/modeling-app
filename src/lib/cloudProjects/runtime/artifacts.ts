import { projects, type ProjectArtifact } from '@kittycad/lib'
import { collectApiPages } from '@src/lib/apiPagination'
import { cloudCall } from '@src/lib/cloudProjects/runtime/api'
import type {
  CloudApiConfig,
  RemoteProject,
} from '@src/lib/cloudProjects/runtime/types'
import type { IZooDesignStudioFS } from '@src/lib/fs-zds/interface'

const maxBytes = 64 * 1024 * 1024
type Output = { name: string; kind: string; data: Blob }

/** One catalog per acknowledged version. Never expose the account token to consumers. */
export function createProjectArtifacts(
  paths: IZooDesignStudioFS,
  root: string,
  project: RemoteProject,
  config: () => CloudApiConfig,
  current: () => boolean
) {
  const target = { id: project.id, version_id: String(project.revision) }
  const sources = new Map(
    project.files?.map((file) => [paths.join(root, file.relative_path), file])
  )
  const owner = config().accountId
  const byName = new Map<string, ProjectArtifact>()
  let listing: Promise<void> | undefined

  function remember(entries: ProjectArtifact[]) {
    for (const entry of entries) {
      if (
        entry.project_id !== target.id ||
        entry.version_id !== target.version_id ||
        entry.producer !== 'user_upload' ||
        entry.created_by !== owner ||
        byName.has(entry.name)
      )
        continue
      byName.set(entry.name, entry)
    }
  }

  // A single catalog serves all siblings. Cancelling a card must not cancel the others.
  async function list(lifetime: AbortSignal) {
    if (!current() || lifetime.aborted) return
    listing ??= cloudCall(
      config(),
      (client) =>
        collectApiPages(
          projects.list_project_artifacts_pager({
            client,
            ...target,
            limit: 100,
          })
        ),
      {
        signal: AbortSignal.any([lifetime, AbortSignal.timeout(5000)]),
        cache: 'no-store',
      }
    )
      .then(remember)
      .catch((error) => {
        listing = undefined
        return Promise.reject(error)
      })
    await listing
    if (current()) return byName as ReadonlyMap<string, ProjectArtifact>
  }

  async function download(entry: ProjectArtifact, signal: AbortSignal) {
    if (
      !current() ||
      signal.aborted ||
      byName.get(entry.name) !== entry ||
      !(entry.byte_size > 0 && entry.byte_size <= maxBytes)
    )
      return
    const response = await cloudCall(
      config(),
      (client) =>
        projects.download_project_artifact({
          client,
          ...target,
          artifact_id: entry.id,
        }),
      { signal }
    )
    if (!response.ok) return
    // The API verifies the digest while streaming. An interrupted body is a miss.
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.length === entry.byte_size && current()) return bytes
  }

  async function publish(
    source: string,
    outputs: Output[],
    signal: AbortSignal
  ) {
    if (
      !current() ||
      !listing ||
      signal.aborted ||
      project.access?.can_edit !== true ||
      outputs.some((file) => byName.has(file.name)) ||
      outputs.reduce((total, file) => total + file.data.size, 0) > maxBytes
    )
      return
    const body = {
      artifacts: outputs.map(({ name, kind, data }) => ({
        name,
        kind,
        content_type: data.type,
        metadata: { source },
      })),
    }
    const files = [
      {
        name: 'body',
        data: new Blob([JSON.stringify(body)], { type: 'application/json' }),
      },
      ...outputs,
    ]
    const entries = await cloudCall(
      config(),
      (client) =>
        projects.create_project_artifacts({ client, ...target, files }),
      { signal }
    )
    remember(entries)
  }

  return (src: string, hashes: ReadonlyMap<string, string>) => {
    if (!owner) return
    const inputs = new Map<string, string>()
    for (const [path, hash] of hashes) {
      const file = sources.get(path)
      if (!file || file.sha256 !== hash) return
      inputs.set(path, file.relative_path)
    }
    const source = inputs.get(src)
    if (!source) return
    return {
      source,
      inputs,
      isEntrypoint: source === project.entrypoint_path,
      list,
      download,
      publish: (outputs: Output[], signal: AbortSignal) =>
        publish(source, outputs, signal),
    }
  }
}
