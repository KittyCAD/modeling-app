import { signal } from '@preact/signals-core'
import { isArray, isRecord } from '@src/lib/utils'
import {
  parseResourceName,
  type ResourceDirectory,
} from '@src/lib/resources/directory'
import { promptSource, editableSource } from '@src/lib/zookeeper/projectPaths'
import type { ProjectRequest } from '@src/lib/zookeeper/conversation'
import { withAPIBaseURL } from '@src/lib/withBaseURL'
import fs from '@src/lib/fs-zds'

export const migrationPrompt = 'Migrate this project to KCL 3.0.'

export function migration(
  version: (code: string) => Promise<unknown>
): ProjectRequest {
  return {
    text: migrationPrompt,
    async prepare(source, requestId) {
      const { project_id, active_file, current_files } = source
      if (!/^(cloud|local):[\w-]+$/.test(project_id))
        return Promise.reject(new Error('Save the project before migrating.'))
      const bytes = active_file && current_files[active_file]
      if (
        !bytes ||
        (await version(new TextDecoder().decode(Uint8Array.from(bytes)))) !==
          '2.0'
      )
        return Promise.reject(
          new Error('Migration requires a KCL 2.0 entrypoint.')
        )
      return {
        type: 'migrate_kcl',
        request: {
          request_id: requestId,
          project_snapshot: { project_id, snapshot_id: requestId },
          target: '3.0',
          entrypoint: active_file,
          current_files,
        },
      }
    },
  }
}

type Original = { projectId: string; conversationId: string; requestId: string }
function original(item: unknown): item is Original {
  return (
    isRecord(item) &&
    typeof item.projectId === 'string' &&
    typeof item.conversationId === 'string' &&
    typeof item.requestId === 'string'
  )
}

// Only the latest request for a project can offer recovery. The API keeps
// the bytes. Persist identifiers even if the admission response gets lost.
export function originals(
  directory: Pick<ResourceDirectory, 'read' | 'write'>
) {
  const name = parseResourceName('originals.json')
  const entries = signal(new Map<string, Original>())
  const touched = new Set<string>()
  const ready = signal(false)
  let pending = (async () => {
    if (name instanceof Error) return
    const raw = await directory.read(name)
    const rows: unknown = raw ? JSON.parse(raw) : []
    const next = new Map(entries.peek())
    if (isArray(rows))
      for (const row of rows)
        if (original(row) && !touched.has(row.projectId))
          next.set(row.projectId, row)
    entries.value = next
  })()
    .catch(() => {
      console.warn('Could not read migration history.')
    })
    .finally(() => {
      ready.value = true
    })
  function record(projectId: string, item?: Original) {
    touched.add(projectId)
    const next = new Map(entries.peek())
    if (item) next.set(projectId, item)
    else if (!next.delete(projectId) && ready.peek()) return
    entries.value = next
    if (name instanceof Error) return
    pending = pending
      .then(() =>
        directory.write(name, JSON.stringify([...entries.peek().values()]))
      )
      .catch(() => {
        console.warn('Could not save migration history.')
      })
  }
  return {
    record,
    loaded: () => pending,
    find: (id: string) =>
      [...entries.value.values()].find((item) => item.conversationId === id),
  }
}

export async function fetchOriginal(
  requestId: string,
  root: string,
  token: string,
  signal: AbortSignal
) {
  const response = await fetch(
    withAPIBaseURL(
      '/ml/kcl/migrations/' + encodeURIComponent(requestId) + '/original'
    ),
    {
      headers: { Authorization: 'Bearer ' + token },
      credentials: 'include',
      signal,
    }
  )
  if (!response.ok)
    return new Error(
      'Original files unavailable (HTTP ' + response.status + ').'
    )
  return originalEdits(root, await response.json())
}
export function originalEdits(root: string, data: unknown) {
  if (!isRecord(data) || !Object.keys(data).length)
    return new Error('The migration snapshot contains no files.')
  const edits = []
  for (const [path, raw] of Object.entries(data)) {
    if (
      !promptSource(path) ||
      !isArray(raw) ||
      !raw.every(
        (n): n is number =>
          typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 255
      )
    )
      return new Error('The migration snapshot contains an invalid file.')
    const bytes = Uint8Array.from(raw)
    edits.push({
      path: fs.join(root, path),
      contents: editableSource(path)
        ? new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
            bytes
          )
        : bytes,
    })
  }
  return edits
}
