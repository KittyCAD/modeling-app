import { signal, type Signal } from '@preact/signals-core'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'

type PendingRemoval = { path: string }

const pending = new WeakMap<
  OpenProjectSession,
  Signal<readonly PendingRemoval[]>
>()

export function pendingFileRemovals(session: OpenProjectSession) {
  const existing = pending.get(session)
  if (existing) {
    return existing
  }
  const removals = signal<readonly PendingRemoval[]>([])
  pending.set(session, removals)
  return removals
}
