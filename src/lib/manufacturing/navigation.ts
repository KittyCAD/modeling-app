import { globalNavigation } from '@src/lib/workspaces/globalNavigation'
import type { Entry } from '@src/lib/navigation/entry'
import type { EntryField } from '@src/lib/navigation/registry/persistence'
import { PATHS } from '@src/lib/navigation/paths'
import {
  selectedResource,
  type createWorkspaceTabs,
  workspaceTabId,
} from '@src/lib/workspaces/tabs'
import { batch, signal } from '@preact/signals-core'
import { validate } from 'uuid'

/** A job is addressable even without a source project or an account history row. */
export const jobNavigation = globalNavigation('job', (id) => {
  const valid = id && validate(id)
  return {
    defaultWorkspace: 'manufacture',
    kind: 'manufacturing.job',
    id: valid ? id : null,
    label: valid ? 'Job ' + id.slice(0, 8) : 'Unavailable job',
    missingWorkspace: 'This job is unavailable. Manufacturing is disabled.',
  }
})

export function selectedJob(tabs: ReturnType<typeof createWorkspaceTabs>) {
  const resource = selectedResource(tabs)
  return resource?.kind === 'manufacturing.job' ? resource.id : undefined
}

export function createReceiptNavigation() {
  const key = 'receipt'
  const account = signal<string | null>()
  const selection = signal<{
    entryKey: string
    homeTab?: string
    value: string
  }>()
  function read(entry: Entry, scope = account.value) {
    if (!scope) return
    const current = selection.value
    if (current?.entryKey === entry.key) return current.value
    const query = new URLSearchParams(entry.search)
    const saved = query.getAll(key)
    if (saved.length)
      return saved.length === 1 && entry.state?.receiptAccount === scope
        ? saved[0]
        : undefined
    // A global job can change while another pane keeps its receipt.
    if (
      current?.homeTab &&
      entry.pathname === PATHS.HOME &&
      query.get('workspace') === 'manufacture' &&
      workspaceTabId(entry.state, entry.key) === current.homeTab
    )
      return current.value
  }
  const persistence: EntryField = {
    kind: 'entry',
    key,
    owner: 'manufacturing.receipt',
    publish(entry) {
      const savedAccount = entry.state?.receiptAccount
      const scope =
        account.value === undefined && typeof savedAccount === 'string'
          ? savedAccount
          : account.value
      const value = read(entry, scope)
      return value ? { value, history: scope ?? undefined } : undefined
    },
    restore(_entry, history) {
      return { receiptAccount: history }
    },
  }
  return {
    persistence,
    setAccount(scope?: string) {
      const prior = account.peek()
      const next = scope ?? (prior === undefined ? undefined : null)
      if (prior === next) return
      batch(() => {
        selection.value = undefined
        account.value = next
      })
    },
    job(entry: Entry, pane: string) {
      const ids = new URLSearchParams(read(entry)).getAll(pane)
      return ids.length === 1 && validate(ids[0]) ? ids[0] : undefined
    },
    set(entry: Entry, tabId: string, pane: string, job?: string) {
      if (!account.peek()) return
      const params = new URLSearchParams(read(entry))
      if (job) params.set(pane, job)
      else params.delete(pane)
      const value = params.toString()
      const current = selection.peek()
      if (current?.entryKey !== entry.key || current.value !== value)
        selection.value = {
          entryKey: entry.key,
          homeTab: entry.pathname === PATHS.HOME ? tabId : undefined,
          value,
        }
    },
  }
}
