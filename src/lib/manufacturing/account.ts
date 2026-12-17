import type { Part } from '@src/lib/manufacturing/part'
import { factory, type FactoryCustomerJobSummary } from '@kittycad/lib'
import { computed, signal } from '@preact/signals-core'
import { createKCClient } from '@src/lib/kcClient'
import type { FactoryJob } from '@src/lib/home/registry/contract'
import {
  loadCatalog,
  loadOptions,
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

export interface RecentJob extends FactoryJob {
  createdAt?: string
  updatedAt?: string
}

export function summary(
  job: Pick<FactoryCustomerJobSummary, 'id' | 'status'> &
    Partial<FactoryCustomerJobSummary>
): RecentJob {
  const status = job.status.replaceAll('_', ' ')
  return {
    id: job.id,
    createdAt: job.created_at,
    updatedAt: job.updated_at,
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
  const history = signal<RecentJob[]>([])
  // Homebase shows current work. The history includes archived jobs, like the portal.
  const jobs = computed(() =>
    history.value.filter((job) => job.status !== 'Archived').slice(0, 30)
  )
  const nextPage = signal<string>()
  const loading = signal(false)
  const failed = signal(false)
  const pending = signal(false)
  const uncertain = signal(false)
  const clientFor = (signal: AbortSignal) =>
    createKCClient(token, undefined, { signal, cache: 'no-store' })
  let listing: AbortController | undefined
  async function refresh(pageToken?: string) {
    listing?.abort()
    listing = new AbortController()
    const signal = AbortSignal.any([lifetime.signal, listing.signal])
    const client = clientFor(signal)
    loading.value = true
    failed.value = false
    try {
      const params = { client, limit: 30, page_token: pageToken }
      const page = await (org
        ? factory.list_org_factory_jobs(params)
        : factory.list_user_factory_jobs(params))
      if (signal.aborted) return
      const rows = new Map(
        (pageToken ? history.peek() : []).map((job) => [job.id, job])
      )
      for (const job of page.items) rows.set(job.id, summary(job))
      history.value = [...rows.values()]
      nextPage.value = page.next_page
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
    history,
    nextPage,
    detail(jobId: string, signal: AbortSignal) {
      const params = {
        client: clientFor(AbortSignal.any([lifetime.signal, signal])),
        job_id: jobId,
      }
      return org
        ? factory.get_org_factory_job(params)
        : factory.get_user_factory_job(params)
    },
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
    options: (signal: AbortSignal) =>
      loadOptions(clientFor(AbortSignal.any([lifetime.signal, signal]))),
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
          history.value = [
            { ...summary(outcome), title: order.part.entry },
            ...history.peek().filter((job) => job.id !== outcome.id),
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
