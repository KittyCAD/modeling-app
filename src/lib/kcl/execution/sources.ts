import type { ProjectSourceSnapshot } from '@src/lib/projectSession/next/contract'

export type KclSourceSnapshot = ProjectSourceSnapshot

// The runtime publishes defensive copies. Keep the capture identity across
// replays without keeping the original project's file buffers alive.
const captures = new WeakMap<KclSourceSnapshot, symbol>()

export function sourceCapture(snapshot: KclSourceSnapshot) {
  let id = captures.get(snapshot)
  if (!id) {
    id = Symbol()
    captures.set(snapshot, id)
  }
  return id
}

export function publishedSources(
  snapshot: KclSourceSnapshot,
  files: KclSourceSnapshot['files']
) {
  const copy = {
    src: snapshot.src,
    files: new Map([...files].map(([path, bytes]) => [path, bytes.slice()])),
  }
  captures.set(copy, sourceCapture(snapshot))
  return copy
}
