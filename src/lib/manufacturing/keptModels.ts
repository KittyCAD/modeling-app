import { type Signal, signal } from '@preact/signals-core'
import type { DraftPart } from '@src/lib/manufacturing/draft'

export function createKeptModels() {
  // Draft edits preserve the submitted parts array; reopening a job replaces it.
  const drafts = new WeakMap<
    readonly DraftPart[],
    Map<string, Signal<string | undefined>>
  >()

  function keptVersion(submitted: readonly DraftPart[], entry: string) {
    let entries = drafts.get(submitted)
    if (!entries) {
      entries = new Map()
      drafts.set(submitted, entries)
    }
    let version = entries.get(entry)
    if (!version) {
      version = signal<string>()
      entries.set(entry, version)
    }
    return version
  }

  return {
    keep(submitted: readonly DraftPart[], entry: string, version: string) {
      keptVersion(submitted, entry).value = version
    },
    has(submitted: readonly DraftPart[], entry: string, version: string) {
      return keptVersion(submitted, entry).value === version
    },
  }
}
