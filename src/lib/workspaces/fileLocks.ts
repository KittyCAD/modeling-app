import { hasFile } from '@src/lib/projectSession/next/fileTree'
import { computed, signal, type ReadonlySignal } from '@preact/signals-core'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { LayoutLeaf } from '@src/lib/workspaces/layout'

export type FileLock = {
  opening: OpenProjectSession
  areaId: string
  view: EditorAreaGroup
  path: string
  available: ReadonlySignal<boolean>
}

// Locks belong to a live arrangement, outside its serializable layout.
export function createFileLocks() {
  const locks = signal<ReadonlyMap<string, FileLock>>(new Map())
  function set(id: string, lock?: FileLock) {
    const next = new Map(locks.peek())
    if (lock) next.set(id, lock)
    else next.delete(id)
    locks.value = next
  }
  return {
    // Capture the immutable map for Arrange cancellation, never for storage.
    checkpoint() {
      const initial = locks.peek()
      return () => {
        locks.value = initial
      }
    },
    get(opening: OpenProjectSession, id: string, areaId: string) {
      const lock = locks.value.get(id)
      return lock?.opening === opening && lock.areaId === areaId
        ? lock
        : undefined
    },
    hasLocks(opening: OpenProjectSession) {
      return Array.from(locks.value.values()).some(
        (lock) => lock.opening === opening
      )
    },
    lock(item: LayoutLeaf, opening: OpenProjectSession, view: EditorAreaGroup) {
      const path = view.editor.src.peek()
      if (path && !view.editor.signal.aborted && !opening.signal.aborted)
        set(item.id, {
          opening,
          areaId: item.areaId,
          view,
          path,
          available: computed(() => {
            const source = view.editor.src.value
            return !!source && hasFile(opening.project.value, source)
          }),
        })
    },
    unlock(id: string) {
      set(id)
    },
    copy(from: string, to: string) {
      const lock = locks.peek().get(from)
      if (lock) set(to, lock)
    },
    retain(items: readonly LayoutLeaf[]) {
      for (const [id, lock] of locks.peek()) {
        if (
          !items.some(
            (item) =>
              item.id === id &&
              item.scope === 'file' &&
              item.areaId === lock.areaId
          )
        )
          set(id)
      }
    },
  }
}
