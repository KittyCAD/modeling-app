import type { App } from '@src/lib/app'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import {
  createSubmission,
  type Submission,
} from '@src/lib/manufacturing/submission'
import { type FactoryCustomerJobSummary, factory } from '@kittycad/lib'
import { signal, type ReadonlySignal } from '@preact/signals-core'
import { createKCClient } from '@src/lib/kcClient'
import {
  loadCatalog,
  type Order,
  type Outcome,
  submitJob,
  type submittedModels,
} from '@src/lib/manufacturing/api'
import { validate } from 'uuid'

import { type FactoryDraft, draftActions } from '@src/lib/manufacturing/draft'

export {
  type FactoryDraft,
  hasSubmissionChanges,
} from '@src/lib/manufacturing/draft'

export interface RecentJob {
  id: string
  title: string
  status: string
  createdAt?: string
  updatedAt?: string
  tone?: 'active' | 'pending' | 'complete'
  projectId?: string
  partCount?: number
  jobVersionId?: string
  submitted?: ReturnType<typeof submittedModels>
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
    projectId:
      job.project_id && validate(job.project_id) ? job.project_id : undefined,
    partCount: typeof job.part_count === 'number' ? job.part_count : undefined,
    jobVersionId: job.current_version_id,
    title: 'Job ' + job.id.slice(0, 8),
    status: status.charAt(0).toUpperCase() + status.slice(1),
    tone: /complete|deliver|shipped/i.test(status)
      ? 'complete'
      : /new|quoting|pending/i.test(status)
        ? 'pending'
        : 'active',
  }
}

// The list identifies the Factory revision, not the model versions.
function sameSubmission(job: RecentJob, cached?: RecentJob) {
  return (
    job.id === cached?.id &&
    !!job.jobVersionId &&
    job.jobVersionId === cached.jobVersionId &&
    !!job.projectId &&
    job.projectId === cached.projectId
  )
}

export function createFactoryAccount(
  token: string | (() => string),
  org: boolean,
  owner: string | (() => string),
  orgId?: string,
  verified: () => boolean = () => true
) {
  const lifetime = new AbortController()
  const draft = signal<FactoryDraft>({})
  const history = signal<RecentJob[]>([])
  const nextPage = signal<string>()
  const loading = signal(false)
  const failed = signal(false)
  const readingPart = signal<AbortSignal>()
  const pending = signal(false)
  const uncertain = signal(false)
  const clientFor = (signal: AbortSignal) =>
    createKCClient(typeof token === 'string' ? token : token(), undefined, {
      signal,
      cache: 'no-store',
    })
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
      const known = new Map(history.peek().map((job) => [job.id, job]))
      const rows = pageToken ? known : new Map<string, RecentJob>()
      for (const job of page.items) {
        const row = summary(job)
        const cached = known.get(job.id)
        if (sameSubmission(row, cached)) row.submitted = cached?.submitted
        rows.set(job.id, row)
      }
      history.value = [...rows.values()]
      nextPage.value = page.next_page
    } catch {
      if (!signal.aborted) failed.value = true
    } finally {
      if (!signal.aborted) loading.value = false
    }
  }
  function detail(jobId: string, signal: AbortSignal) {
    const params = {
      client: clientFor(AbortSignal.any([lifetime.signal, signal])),
      job_id: jobId,
    }
    return org
      ? factory.get_org_factory_job(params)
      : factory.get_user_factory_job(params)
  }
  const account = {
    submission(
      app: App,
      expected: FactoryDraft,
      opening?: OpenProjectSession
    ): Submission {
      return createSubmission(app, account, draft, expected, opening)
    },
    get owner() {
      return typeof owner === 'string' ? owner : owner()
    },
    org,
    orgId,
    clientFor,
    lifetime: lifetime.signal,
    verified,
    draft: draft as ReadonlySignal<FactoryDraft>,
    ...draftActions(
      draft,
      () =>
        verified() &&
        !lifetime.signal.aborted &&
        !pending.peek() &&
        !uncertain.peek()
    ),
    canReplace(submission: FactoryDraft) {
      return (
        verified() &&
        !lifetime.signal.aborted &&
        draft.peek() === submission &&
        !pending.peek() &&
        !readingPart.peek() &&
        !uncertain.peek() &&
        !submission.copyUncertain
      )
    },
    history,
    rememberSubmission(row: RecentJob) {
      if (lifetime.signal.aborted || !row.submitted) return
      history.value = history
        .peek()
        .map((job) =>
          sameSubmission(row, job) ? { ...job, submitted: row.submitted } : job
        )
    },
    nextPage,
    detail,
    loading,
    failed,
    readingPart,
    pending,
    uncertain,
    refresh,
    dispose: () => {
      lifetime.abort()
      draft.value = {}
    },
    catalog: (signal: AbortSignal, includeDelivery = true) =>
      loadCatalog(
        clientFor(AbortSignal.any([lifetime.signal, signal])),
        org,
        includeDelivery
      ),
    // One account can have several Areas. A confirmed upload belongs to the account
    // and may finish after the initiating Area closes.
    async submit(order: Order): Promise<Outcome> {
      const { signal } = lifetime
      if (!verified() || signal.aborted || pending.peek() || uncertain.peek())
        return {
          kind: 'rejected',
          message: 'Check your Zoo Manufacturing jobs before submitting.',
        }
      pending.value = true
      try {
        if (order.jobId) {
          // A revision replaces the entire parts list. Check the draft's base
          // right before posting. Only the API can guard against concurrent writes.
          const base = draft.peek()
          const latest = await detail(order.jobId, signal).catch(
            () => undefined
          )
          if (
            !latest?.job?.id ||
            !latest.job.current_version_id ||
            !latest.current_version?.id ||
            signal.aborted
          )
            return {
              kind: 'rejected',
              message:
                'Could not verify the latest job revision. Nothing was submitted. Try again.',
            }
          if (
            draft.peek() !== base ||
            base.order !== order ||
            base.jobId !== order.jobId ||
            latest.job.id !== order.jobId ||
            latest.project_id !== order.lines[0]?.part.project?.id ||
            latest.job.current_version_id !== base.jobVersionId ||
            latest.current_version.id !== base.jobVersionId
          )
            return {
              kind: 'rejected',
              message:
                'This job has changed. Cancel this revision and reopen the job in Manufacturing to start from its latest version.',
            }
        }
        const outcome = await submitJob(
          clientFor(signal),
          org,
          order,
          signal,
          verified
        )
        if (signal.aborted) return { kind: 'uncertain' }
        if (outcome.kind === 'submitted') {
          listing?.abort()
          loading.value = false
          failed.value = false
          const first = order.lines[0].part
          const row = summary({
            ...outcome,
            project_id: first.project?.id,
            part_count: order.lines.length,
          })
          if (row.projectId) row.submitted = outcome.submitted
          else row.title = order.lines.map((line) => line.part.entry).join(', ')
          history.value = [
            row,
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
  return account
}
export type FactoryAccount = ReturnType<typeof createFactoryAccount>
