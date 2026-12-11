import { signal } from '@preact/signals-core'

const revisions = signal<ReadonlyMap<string, number>>(new Map())

export function projectThumbnailRevision(path: string | undefined) {
  return path ? revisions.value.get(path) : undefined
}

export function markProjectThumbnailWritten(path: string) {
  const next = new Map(revisions.peek())
  next.set(path, (next.get(path) ?? 0) + 1)
  revisions.value = next
}
