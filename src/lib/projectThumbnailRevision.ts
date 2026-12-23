import { signal } from '@preact/signals-core'

const revisions = signal<ReadonlyMap<string, number>>(new Map())
const thumbnailJobs = signal<ReadonlyMap<string, number>>(new Map())

export function projectThumbnailRevision(path: string | undefined) {
  return path ? revisions.value.get(path) : undefined
}

export function markProjectThumbnailWritten(path: string) {
  const next = new Map(revisions.peek())
  next.set(path, (next.get(path) ?? 0) + 1)
  revisions.value = next
}

export function isProjectThumbnailGenerating(path: string | undefined) {
  return path !== undefined && thumbnailJobs.value.has(path)
}

export function beginProjectThumbnailGeneration(path: string) {
  const jobs = new Map(thumbnailJobs.peek())
  jobs.set(path, (jobs.get(path) ?? 0) + 1)
  thumbnailJobs.value = jobs

  return () => {
    const jobs = new Map(thumbnailJobs.peek())
    const count = jobs.get(path) ?? 0
    if (count > 1) jobs.set(path, count - 1)
    else jobs.delete(path)
    thumbnailJobs.value = jobs
  }
}
