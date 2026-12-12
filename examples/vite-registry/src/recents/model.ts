import { service } from '../core/architecture.ts'
import { createStateSlice } from '../core/state-slice.ts'
import type { Resource } from '../file-system/contract.ts'
import { parsePinReference } from '../layout/pin-reference.ts'
import type { CloudAccount, PinReference } from '../layout/pin-reference.ts'
import type { SnapshotStorage } from '../core/state-slice.ts'

type CloudReference = Extract<PinReference, { source: 'cloud' }>

export interface OpenedResource {
  readonly kind: 'file' | 'folder' | 'cloud-project'
  readonly id: string
  readonly name: string
  readonly cloud?: CloudReference
}

export interface Recent extends OpenedResource {
  readonly openedAt: number
}

const storageKey = 'plankton.recents'
const limit = 10

function isRecent(value: unknown): value is Recent {
  if (!value || typeof value !== 'object') return false
  const item = value as Partial<Recent>
  return (item.kind === 'file' || item.kind === 'folder' || item.kind === 'cloud-project')
    && typeof item.id === 'string' && !!item.id && typeof item.name === 'string' && !!item.name
    && typeof item.openedAt === 'number' && Number.isFinite(item.openedAt)
}

function recentKey(item: OpenedResource) {
  return JSON.stringify([item.cloud?.environment, item.cloud?.accountId, item.kind, item.id])
}

export function visibleRecent(item: OpenedResource, account: CloudAccount | undefined) {
  if (item.cloud) return item.cloud.accountId === account?.accountId && item.cloud.environment === account.environment
  return !item.id.startsWith('cloud-project:')
}

function normalize(items: readonly Recent[]) {
  const unique = new Map<string, Recent>()
  for (const item of [...items].sort((a, b) => b.openedAt - a.openedAt)) {
    const id = recentKey(item)
    if (!unique.has(id)) unique.set(id, item)
    if (unique.size === limit) break
  }
  return [...unique.values()]
}

function decode(snapshot: string): readonly Recent[] | undefined {
  try {
    const parsed = JSON.parse(snapshot)
    if (parsed?.version !== 1 || !Array.isArray(parsed.items)) return
    return normalize(parsed.items.filter(isRecent).flatMap(({ id, kind, name, openedAt, cloud: raw }: Recent) => {
      const cloud = parsePinReference(raw)
      if (raw !== undefined && cloud?.source !== 'cloud') return []
      return [{ id, kind, name, openedAt, cloud: cloud?.source === 'cloud' ? cloud : undefined }]
    }))
  } catch {
    return undefined
  }
}

export function createRecents(storage: SnapshotStorage = {
  read() {
    try { return localStorage.getItem(storageKey) } catch { return null }
  },
  write(snapshot) {
    // Opening local resources should still work when browser storage is unavailable.
    try { localStorage.setItem(storageKey, snapshot) } catch {}
  },
}) {
  const saved = createStateSlice<readonly Recent[]>({
    initial: [],
    decode,
    encode: (items) => JSON.stringify({ version: 1, items }),
    storage,
  })
  const local = new Map<string, Resource>()
  return {
    items: saved.value,
    persistence: saved.extension,
    localResource(item: OpenedResource) { return local.get(recentKey(item)) },
    recordOpen({ id, kind, name, cloud }: OpenedResource, resource?: Resource) {
      const item = { id, kind, name, cloud, openedAt: Date.now() }
      const next = normalize([item, ...saved.value.peek()])
      if (resource?.origin !== 'zoo-cloud' && resource) local.set(recentKey(item), resource)
      const visible = new Set(next.map(recentKey))
      for (const key of local.keys()) if (!visible.has(key)) local.delete(key)
      saved.set(next)
    },
  }
}

export type Recents = ReturnType<typeof createRecents>
export const recentsService = service<Pick<Recents, 'items' | 'recordOpen'>>('Recents')
