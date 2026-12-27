import type { Editor } from '@src/lib/editors/registry/contract'
import { effect, signal, type Signal } from '@preact/signals-core'

// The Files pane can unmount while a read is pending. The project lifetime
// keeps that request visible to Code and lets a later selection supersede it.
const requests = new WeakMap<AbortSignal, Signal<AbortController | undefined>>()
export function pendingFileOpen(lifetime: AbortSignal) {
  let request = requests.get(lifetime)
  if (!request) {
    request = signal<AbortController | undefined>(undefined)
    requests.set(lifetime, request)
  }
  return request
}

/** A browser test can delay one file selection without mutating the shared filesystem service. */
const pendingReads = new WeakMap<AbortSignal, Map<string, Promise<void>>>()
export function playwrightFileReads(lifetime: AbortSignal) {
  let reads = pendingReads.get(lifetime)
  if (!reads) {
    reads = new Map()
    pendingReads.set(lifetime, reads)
  }
  return reads
}

/** A preview belongs to the opening, even when opening Code collapses Files. */
export interface FilePreview {
  owner: symbol
  hiddenDocument?: Pick<Editor, 'subscribe'>
  message?: string
  openAnyway?: () => void
  importFile?: () => void
}

const previews = new WeakMap<AbortSignal, Signal<FilePreview | undefined>>()
export function filePreview(lifetime: AbortSignal) {
  let preview = previews.get(lifetime)
  if (!preview) {
    preview = signal<FilePreview | undefined>(undefined)
    const current = preview
    // A toolbar import edits the document behind the preview. Return to Code
    // on the edit, leaving the preview in place if the command is cancelled.
    const stop = effect(() =>
      current.value?.hiddenDocument?.subscribe(({ docChanged }) => {
        if (docChanged) current.value = undefined
      })
    )
    lifetime.addEventListener('abort', stop, { once: true })
    previews.set(lifetime, preview)
  }
  return preview
}
