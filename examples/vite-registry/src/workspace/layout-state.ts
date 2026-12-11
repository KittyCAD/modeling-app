import { createStateSlice } from '../core/state-slice.ts'
import type { SnapshotStorage } from '../core/state-slice.ts'

interface LayoutSnapshot {
  readonly statusBarVisible: boolean
}

const storageKey = 'plankton.workspace.layout'

function decode(snapshot: string): LayoutSnapshot | undefined {
  try {
    const value: unknown = JSON.parse(snapshot)
    if (!value || typeof value !== 'object') return
    if (!('version' in value) || value.version !== 1) return
    if (!('statusBarVisible' in value) || typeof value.statusBarVisible !== 'boolean') return
    return { statusBarVisible: value.statusBarVisible }
  } catch {
    return undefined
  }
}

export function createWorkspaceLayoutState(storage: SnapshotStorage = {
  read: () => {
    try {
      return localStorage.getItem(storageKey)
    } catch {
      return null
    }
  },
  write: (snapshot) => localStorage.setItem(storageKey, snapshot),
}) {
  return createStateSlice<LayoutSnapshot>({
    initial: { statusBarVisible: true },
    decode,
    encode: (layout) => JSON.stringify({ version: 1, ...layout }),
    storage,
    shareKey: 'layout',
  })
}

export type WorkspaceLayoutState = ReturnType<typeof createWorkspaceLayoutState>
