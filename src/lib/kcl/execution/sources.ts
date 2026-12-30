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

export function sameSource(a: KclSourceSnapshot, b: KclSourceSnapshot) {
  if (a.src !== b.src || a.files.size !== b.files.size) return false
  for (const [path, bytes] of a.files) {
    const other = b.files.get(path)
    if (
      !other ||
      other.length !== bytes.length ||
      !bytes.every((byte, i) => byte === other[i])
    )
      return false
  }
  return true
}
