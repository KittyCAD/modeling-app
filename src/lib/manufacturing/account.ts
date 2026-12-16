import type { Part } from '@src/lib/manufacturing/part'
import { factory } from '@kittycad/lib'
import { signal } from '@preact/signals-core'
import { createKCClient } from '@src/lib/kcClient'
import type { FactoryJob } from '@src/lib/home/registry/contract'
import {
  loadCatalog,
  submitJob,
  type Order,
  type Outcome,
} from '@src/lib/manufacturing/api'

// The selected part is a snapshot, independent of the current editor.
// Keep one quote in memory for this signed-in account across project changes.
export interface FactoryDraft {
  part?: Part
  projectRoot?: string
  order?: Order
  receipt?: Extract<Outcome, { kind: 'submitted' }>
  fields?: Readonly<Record<string, string>>
}

function summary(job: { id: string; status: string }): FactoryJob {
  const status = job.status.replaceAll('_', ' ')
  return {
    id: job.id,
    title: 'Job ' + job.id.slice(0, 8),
    status: status.charAt(0).toUpperCase() + status.slice(1),
    tone: /complete|deliver|shipped/i.test(status)
      ? 'complete'
      : /new|quoting|pending/i.test(status)
        ? 'pending'
        : 'active',
  }
}

export function createFactoryAccount(
  token: string,
  org: boolean,
  owner: string
) {
  const lifetime = new AbortController()
  const draft = signal<FactoryDraft>({})
  const jobs = signal<FactoryJob[]>([])
  const loading = signal(false)
  const failed = signal(false)
  const pending = signal(false)
  const uncertain = signal(false)
  const clientFor = (signal: AbortSignal) =>
    createKCClient(token, undefined, { signal, cache: 'no-store' })
  let listing: AbortController | undefined
  async function refresh() {
    listing?.abort()
    listing = new AbortController()
    const signal = AbortSignal.any([lifetime.signal, listing.signal])
    const client = clientFor(signal)
    loading.value = true
    failed.value = false
    try {
      const page = await (org
        ? factory.list_org_factory_jobs({ client, limit: 30 })
        : factory.list_user_factory_jobs({ client, limit: 30 }))
      if (!signal.aborted)
        jobs.value = page.items
          .filter((job) => job.status !== 'archived')
          .map(summary)
    } catch {
      if (!signal.aborted) failed.value = true
    } finally {
      if (!signal.aborted) loading.value = false
    }
  }
  return {
    owner,
    draft,
    jobs,
    loading,
    failed,
    pending,
    uncertain,
    refresh,
    dispose: () => {
      lifetime.abort()
      draft.value = {}
    },
    catalog: (signal: AbortSignal) =>
      loadCatalog(clientFor(AbortSignal.any([lifetime.signal, signal])), org),
    // One account can have several Areas. A confirmed upload belongs to the account
    // and may finish after the initiating Area closes.
    async submit(order: Order): Promise<Outcome> {
      const { signal } = lifetime
      if (signal.aborted || pending.peek() || uncertain.peek())
        return {
          kind: 'rejected',
          message: 'Check your Factory jobs before submitting.',
        }
      pending.value = true
      try {
        const outcome = await submitJob(clientFor(signal), org, order, signal)
        if (signal.aborted) return { kind: 'uncertain' }
        if (outcome.kind === 'submitted') {
          listing?.abort()
          loading.value = false
          failed.value = false
          jobs.value = [
            { ...summary(outcome), title: order.part.files[0].path },
            ...jobs.peek().filter((job) => job.id !== outcome.id),
          ]
        }
        if (outcome.kind === 'uncertain') uncertain.value = true
        return outcome
      } finally {
        pending.value = false
      }
    },
  }
}
export type FactoryAccount = ReturnType<typeof createFactoryAccount>
