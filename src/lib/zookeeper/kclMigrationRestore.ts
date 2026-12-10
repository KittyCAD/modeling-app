import fsZds from '@src/lib/fs-zds'
import { webSafePathSplit } from '@src/lib/pathUtils'
import { binaryToUuid, isArray, isRecord } from '@src/lib/utils'
import { withAPIBaseURL } from '@src/lib/withBaseURL'
import type { Exchange } from '@src/lib/zookeeper/zookeeperManagerMachine'

export const KCL_MIGRATION_PROMPT = 'Migrate this project to KCL 3.0.'

export interface MigrationOriginal {
  requestId: string
  projectId: string
  savedAt: number
  promptId?: string
  restored?: boolean
}

// Client replay contains an ordinary user message and omits the migration ID.
// Keep only restore identifiers here. API owns and authorizes the file contents.
const storageKey = (conversationId: string) =>
  `zookeeper.migrationOriginals.${conversationId}`

// Multiple conversations can operate on the same project files.
const projectRestoreKey = (projectPath: string) =>
  `zookeeper.migrationRestoreCandidate.${projectPath}`

export function recordMigrationRestoreCandidate(
  projectPath: string,
  requestId: string | undefined
) {
  try {
    localStorage.setItem(projectRestoreKey(projectPath), requestId ?? '')
  } catch (error) {
    console.warn('Could not record migration restore eligibility.', error)
  }
}

export function getMigrationOriginal(
  projectPath: string,
  exchange: Exchange | undefined,
  originals: readonly MigrationOriginal[] | undefined
) {
  if (!exchange || !originals?.length) return
  const response = exchange.responses.findLast(
    (item) => 'end_of_stream' in item
  )
  const id = response?.end_of_stream.id
  const { migrationRequestId, request } = exchange
  try {
    const candidate = localStorage.getItem(projectRestoreKey(projectPath))
    const promptId = id && binaryToUuid(id)
    return originals.find((original) => {
      if (
        original.restored ||
        (candidate !== null && candidate !== original.requestId)
      ) {
        return false
      }
      if (migrationRequestId) return original.requestId === migrationRequestId
      if (original.promptId) return original.promptId === promptId

      // A resumed migration replays as an ordinary user message without its ID.
      return (
        candidate === original.requestId &&
        (!response || !!promptId) &&
        request?.type === 'user' &&
        request.correlation_id === undefined &&
        request.content === KCL_MIGRATION_PROMPT &&
        request.project_name === original.projectId
      )
    })
  } catch {
    return
  }
}

export function getRestorableMigrationOriginal(
  projectPath: string,
  exchange: Exchange | undefined,
  originals: readonly MigrationOriginal[] | undefined
) {
  if (!exchange?.responses.some((item) => 'end_of_stream' in item)) return
  return getMigrationOriginal(projectPath, exchange, originals)
}

export function readMigrationOriginals(
  conversationId: string
): MigrationOriginal[] {
  try {
    const saved: unknown = JSON.parse(
      localStorage.getItem(storageKey(conversationId)) ?? '[]'
    )
    return isArray(saved)
      ? saved.filter(
          (item): item is MigrationOriginal =>
            isRecord(item) &&
            typeof item.requestId === 'string' &&
            typeof item.projectId === 'string' &&
            typeof item.savedAt === 'number' &&
            (item.promptId === undefined ||
              typeof item.promptId === 'string') &&
            (item.restored === undefined || typeof item.restored === 'boolean')
        )
      : []
  } catch {
    return []
  }
}

export function saveMigrationOriginal(
  conversationId: string,
  known: MigrationOriginal[],
  original: MigrationOriginal
) {
  const byId = new Map(
    [...known, ...readMigrationOriginals(conversationId)].map((item) => [
      item.requestId,
      item,
    ])
  )
  byId.set(original.requestId, { ...byId.get(original.requestId), ...original })
  return writeMigrationOriginals(conversationId, [...byId.values()])
}

export function forgetUnadmittedMigration(
  conversationId: string,
  requestId: string
) {
  writeMigrationOriginals(
    conversationId,
    readMigrationOriginals(conversationId).filter(
      (item) => item.requestId !== requestId
    )
  )
}

function writeMigrationOriginals(
  conversationId: string,
  originals: MigrationOriginal[]
) {
  try {
    localStorage.setItem(storageKey(conversationId), JSON.stringify(originals))
  } catch (error) {
    console.warn(
      'Could not save migration restore history on this device.',
      error
    )
  }
  return originals
}

export async function fetchMigrationOriginal(
  requestId: string,
  projectPath: string,
  token: string
) {
  const response = await fetch(
    withAPIBaseURL(
      `/ml/kcl/migrations/${encodeURIComponent(requestId)}/original`
    ),
    {
      headers: { Authorization: `Bearer ${token}` },
      credentials: 'include',
    }
  )
  if (!response.ok)
    return Promise.reject(
      new Error(
        response.status === 404
          ? 'The original files are unavailable for this migration.'
          : `Could not retrieve the original files (HTTP ${response.status}).`
      )
    )
  const data: unknown = await response.json()
  if (!isRecord(data) || Object.keys(data).length === 0)
    return Promise.reject(
      new Error('The migration snapshot contains no files.')
    )
  const edits = []
  for (const [relativePath, bytes] of Object.entries(data)) {
    if (
      /[:\\\0]/.test(relativePath) ||
      webSafePathSplit(relativePath).some(
        (part) => !part || part === '.' || part === '..'
      ) ||
      !isArray(bytes) ||
      !bytes.every(
        (v): v is number =>
          typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 255
      )
    ) {
      return Promise.reject(
        new Error('The migration snapshot contains an invalid file.')
      )
    }
    edits.push({
      path: fsZds.join(projectPath, relativePath),
      contents: Uint8Array.from(bytes),
    })
  }
  return edits
}
