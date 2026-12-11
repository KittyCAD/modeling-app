import { service } from '../core/architecture.ts'
import { createStateSlice } from '../core/state-slice.ts'
import type { SnapshotStorage } from '../core/state-slice.ts'

export interface OpenedResource {
  readonly kind: 'file' | 'folder' | 'cloud-project'
  readonly id: string
  readonly name: string
}

interface Recent extends OpenedResource {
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

function normalize(items: readonly Recent[]) {
  const unique = new Map<string, Recent>()
  for (const item of [...items].sort((a, b) => b.openedAt - a.openedAt)) {
    const id = `${item.kind}:${item.id}`
    if (!unique.has(id)) unique.set(id, item)
    if (unique.size === limit) break
  }
  return [...unique.values()]
}

function decode(snapshot: string): readonly Recent[] | undefined {
  try {
    const parsed = JSON.parse(snapshot)
    if (parsed?.version !== 1 || !Array.isArray(parsed.items)) return
    return normalize(parsed.items.filter(isRecent).map(({ id, kind, name, openedAt }: Recent) => ({ id, kind, name, openedAt })))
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
  return {
    items: saved.value,
    persistence: saved.extension,
    recordOpen({ id, kind, name }: OpenedResource) {
      saved.set(normalize([{ id, kind, name, openedAt: Date.now() }, ...saved.value.peek()]))
    },
  }
}

export type Recents = ReturnType<typeof createRecents>
export const recentsService = service<Pick<Recents, 'items' | 'recordOpen'>>('Recents')
