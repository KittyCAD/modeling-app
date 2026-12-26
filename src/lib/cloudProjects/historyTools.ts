import type { createCloudProjectRuntime } from '@src/lib/cloudProjects/runtime'
import * as api from '@src/lib/cloudProjects/runtime/api'
import {
  parseProjectArchive,
  toArrayBuffer,
} from '@src/lib/cloudProjects/runtime/archive'
import {
  isSafeProjectArchivePath,
  PROJECT_ARCHIVE_LIMITS,
} from '@src/lib/cloudProjects/runtime/archiveContents'
import { planCloudRefresh } from '@src/lib/cloudProjects/runtime/refresh'
import type {
  CloudApiConfig,
  ProjectArchiveFile,
  RemoteProject,
  RemoteProjectFile,
} from '@src/lib/cloudProjects/runtime/types'
import { PROJECT_SETTINGS_FILE_NAME } from '@src/lib/constants'
import type {
  Access,
  RevisionTools,
  SaveRequest,
} from '@src/lib/versionControl/registry/contract'
import { SaveBlocked } from '@src/lib/versionControl/registry/contract'

export type CreateWorkspace = ReturnType<
  typeof createCloudProjectRuntime
>['createProject']
export type RunHistoryQuery = <T>(
  signal: AbortSignal,
  query: (session: CloudApiConfig, signal: AbortSignal) => Promise<T>
) => Promise<T>

function failure(reason: string): Promise<never> {
  return Promise.reject(new SaveBlocked(reason))
}

/** A copy must stay in the same library. Only an explicitly personal project can
 * fall back to the personal root when no library is specified. */
export function historyAccess(project: RemoteProject): Access {
  const { access, library_id: library } = project
  const personal = access?.scope === 'personal'
  const permitted = access?.can_edit === true
  const organization =
    access?.scope === 'organization' && !!access.organization_id
  return {
    checkpoint: permitted,
    workspace: permitted && (personal || (organization && !!library)),
    location: personal
      ? library
        ? 'Same personal library'
        : 'Personal projects'
      : 'Same organization library',
    target: JSON.stringify([
      project.id,
      access?.scope,
      access?.organization_id,
      library,
    ]),
  }
}

async function readSnapshot(
  session: CloudApiConfig,
  project: string,
  revision: string,
  signal: AbortSignal
) {
  const result = await api.getRemoteProjectVersion(
    session,
    { id: project },
    revision,
    signal
  )
  signal.throwIfAborted()
  if (
    result.id !== project ||
    result.revision !== revision ||
    !result.files ||
    result.files.length > PROJECT_ARCHIVE_LIMITS.maxEntries ||
    result.files.some((file) => !isSafeProjectArchivePath(file.relative_path))
  ) {
    return failure('Missing or invalid saved version.')
  }
  const plan = planCloudRefresh({ id: project, files: [] }, result, [])
  if (plan instanceof Error) {
    return Promise.reject(plan)
  }
  return { result, plan }
}

/** Compare bytes as well as the path and length when storage includes a digest. */
async function checkFiles(
  files: readonly ProjectArchiveFile[],
  metadata: readonly RemoteProjectFile[],
  signal: AbortSignal
) {
  const expected = new Map(metadata.map((f) => [f.relative_path, f]))
  if (files.length !== expected.size) {
    return false
  }
  for (const file of files) {
    signal.throwIfAborted()
    const row = expected.get(file.relativePath)
    if (!row || row.byte_size !== file.data.length) {
      return false
    }
    if (row.sha256) {
      const digest = await crypto.subtle.digest(
        'SHA-256',
        toArrayBuffer(file.data)
      )
      const actual = Array.from(new Uint8Array(digest), (n) =>
        n.toString(16).padStart(2, '0')
      ).join('')
      if (actual !== row.sha256.toLowerCase()) {
        return false
      }
    }
    expected.delete(file.relativePath)
  }
  return expected.size === 0
}

async function save(
  session: CloudApiConfig,
  project: string,
  action: SaveRequest,
  signal: AbortSignal,
  create: CreateWorkspace
) {
  const title = action.title.trim()
  if (!title || !action.requestId || !action.revision) {
    return failure('A name and a saved version are required.')
  }
  const { result, plan } = await readSnapshot(
    session,
    project,
    action.revision,
    signal
  )
  const entrypoint = result.entrypoint_path
  if (
    !entrypoint ||
    !plan.selected.some((file) => file.relative_path === entrypoint) ||
    !plan.selected.some(
      (file) => file.relative_path === PROJECT_SETTINGS_FILE_NAME
    ) ||
    (result.project_toml_path &&
      result.project_toml_path !== PROJECT_SETTINGS_FILE_NAME)
  ) {
    return failure(
      'A KCL entrypoint and root project.toml are required to make a copy.'
    )
  }
  if (
    plan.selected.reduce((size, file) => size + file.byte_size, 0) >
    PROJECT_ARCHIVE_LIMITS.maxBytes
  ) {
    return failure('The selected snapshot exceeds the upload limit.')
  }
  if (plan.selected.some((file) => file.relative_path === 'body')) {
    return failure(
      'A file named “body” conflicts with cloud metadata. Rename it before saving.'
    )
  }
  const archive = await api.downloadRemoteProjectArchive(
    session,
    project,
    action.revision,
    undefined,
    signal
  )
  signal.throwIfAborted()
  const files = plan.merge(await parseProjectArchive(archive))
  if (
    files instanceof Error ||
    !(await checkFiles(files, plan.selected, signal))
  ) {
    return failure('The downloaded files did not match the selected version.')
  }
  signal.throwIfAborted()
  // Recheck permissions and destination after the potentially long download.
  const source = await api.getRemoteProject(session, project, signal)
  const access = historyAccess(source)
  signal.throwIfAborted()
  if (
    source.id !== project ||
    access.target !== action.target ||
    !access[action.kind]
  ) {
    return failure('Project access or destination changed. Refresh history.')
  }
  if (action.kind === 'workspace') {
    const copy = await create(title, files, { libraryId: source.library_id })
    return { kind: action.kind, id: copy.id }
  }
  const child = await api.saveAlternateVersion(
    session,
    project,
    files,
    {
      parent_version_id: action.revision,
      title,
      description: action.description.trim(),
      entrypoint_path: entrypoint,
    },
    action.requestId,
    signal
  )
  return {
    kind: action.kind,
    id: child.version_id,
    current: child.current_version_id,
  }
}

export function historyTools(
  project: string,
  run: RunHistoryQuery,
  create: CreateWorkspace
): RevisionTools {
  return {
    workspace: (id = project) => ({
      scope: 'project',
      project: { kind: 'cloud', id },
    }),
    access: (signal) =>
      run(signal, async (session, bound) => {
        const source = await api.getRemoteProject(session, project, bound)
        if (source.id !== project) {
          return failure('Unexpected project.')
        }
        return historyAccess(source)
      }),
    inspect: (revision, signal) =>
      run(signal, async (session, bound) => {
        const { result, plan } = await readSnapshot(
          session,
          project,
          revision,
          bound
        )
        return {
          id: revision,
          description: result.description,
          entrypoint: result.entrypoint_path,
          files: plan.selected.map((file) => ({
            id: file.id,
            path: file.relative_path,
            bytes: file.byte_size,
            hash: file.sha256,
          })),
        }
      }),
    contents: (revision, file, signal) =>
      run(signal, async (session, bound) => {
        const raw = await api.downloadRemoteProjectArchive(
          session,
          project,
          revision,
          [file.id],
          bound
        )
        bound.throwIfAborted()
        const files = await parseProjectArchive(raw)
        const checked = await checkFiles(
          files,
          [
            {
              id: file.id,
              relative_path: file.path,
              byte_size: file.bytes,
              sha256: file.hash,
            },
          ],
          bound
        )
        if (!checked) {
          return failure('The download did not match the requested file.')
        }
        return files[0].data
      }),
    preview: (revision, signal) =>
      run(signal, (session, bound) =>
        api.versionPreview(session, project, revision, bound)
      ),
    archive: (revision, signal) =>
      run(signal, async (session, bound) => {
        const raw = await api.downloadRemoteProjectArchive(
          session,
          project,
          revision,
          undefined,
          bound
        )
        bound.throwIfAborted()
        return new Blob([raw], { type: 'application/zip' })
      }),
    save: (action, signal) =>
      run(signal, (session, bound) =>
        save(session, project, action, bound, create)
      ),
  }
}
