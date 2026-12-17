import { signal, type Signal } from '@preact/signals-core'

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
