import type { App } from '@src/lib/app'
import { createKeptModels } from '@src/lib/manufacturing/keptModels'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import {
  createSubmission,
  type Submission,
} from '@src/lib/manufacturing/submission'
import { type FactoryCustomerJobSummary, factory } from '@kittycad/lib'
import { signal, type ReadonlySignal } from '@preact/signals-core'
import { createKCClient } from '@src/lib/kcClient'
import { loadCatalog, type Order, submitJob } from '@src/lib/manufacturing/api'
import { validate } from 'uuid'
import { subscribeToSet } from '@src/lib/utils'

import {
  isPending,
  type FactoryDraft,
  type SubmissionOutcome,
  draftActions,
  revisionFor,
  sameRevisionParts,
} from '@src/lib/manufacturing/draft'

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
  tone?: 'new' | 'active' | 'pending' | 'complete'
  projectId?: string
  partCount?: number
  jobVersionId?: string
  submittedFile?: string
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
    tone:
      job.status === 'new'
        ? 'new'
        : /complete|deliver|shipped/i.test(status)
          ? 'complete'
          : /quoting|pending/i.test(status)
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
  const available = () =>
    verified() &&
    !lifetime.signal.aborted &&
    !pending.peek() &&
    !uncertain.peek()
  const clientFor = (signal: AbortSignal) =>
    createKCClient(typeof token === 'string' ? token : token(), undefined, {
      signal,
      cache: 'no-store',
    })
  const details = new Set<(jobs?: ReadonlySet<string>) => void>()
  let listing: AbortController | undefined
  async function refresh(pageToken?: string) {
    listing?.abort()
    listing = new AbortController()
    const signal = AbortSignal.any([lifetime.signal, listing.signal])
    const client = clientFor(signal)
    loading.value = true
    failed.value = false
    try {
      // A live refresh must not collapse an already paged list. Re-read only
      // the loaded range, keeping the current rows until all pages arrive.
      const loaded = history.peek().length
      const limit = pageToken ? 30 : Math.min(100, Math.max(30, loaded))
      const known = new Map(history.peek().map((job) => [job.id, job]))
      const rows = pageToken ? known : new Map<string, RecentJob>()
      let cursor = pageToken
      for (let offset = 0; ; offset += limit) {
        const params = { client, limit, page_token: cursor }
        const page = await (org
          ? factory.list_org_factory_jobs(params)
          : factory.list_user_factory_jobs(params))
        if (signal.aborted || !verified()) return
        for (const job of page.items) {
          const row = summary(job)
          const cached = known.get(job.id)
          if (sameSubmission(row, cached))
            row.submittedFile = cached?.submittedFile
          rows.set(job.id, row)
        }
        cursor = page.next_page
        if (pageToken || !cursor || offset + limit >= loaded) break
      }
      history.value = [...rows.values()]
      nextPage.value = cursor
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
  // A successful POST identifies the revision but omits its timestamps.
  async function loadSubmissionDetail(row: RecentJob) {
    const result = await detail(row.id, lifetime.signal).catch(() => undefined)
    const job = result?.job
    if (
      lifetime.signal.aborted ||
      job?.id !== row.id ||
      job.current_version_id !== row.jobVersionId
    )
      return
    history.value = history
      .peek()
      .map((item) =>
        item.id === row.id &&
        item.jobVersionId === row.jobVersionId &&
        !item.updatedAt
          ? { ...item, createdAt: job.created_at, updatedAt: job.updated_at }
          : item
      )
    return result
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
    keptModels: createKeptModels(),
    ...draftActions(draft, available),
    canReplace(submission: FactoryDraft) {
      return (
        available() &&
        draft.peek() === submission &&
        !readingPart.peek() &&
        !submission.copyUncertain
      )
    },
    history,
    rememberSubmission(row: RecentJob) {
      if (lifetime.signal.aborted || !row.submittedFile) return
      history.value = history
        .peek()
        .map((job) =>
          sameSubmission(row, job)
            ? { ...job, submittedFile: row.submittedFile }
            : job
        )
    },
    nextPage,
    onJobsChanged: (listener: (jobs?: ReadonlySet<string>) => void) =>
      subscribeToSet(details, listener),
    clearHistory() {
      // An ownership change does not disclose which job left this account.
      listing?.abort()
      history.value = []
      nextPage.value = undefined
      loading.value = false
      account.invalidateDetails()
    },
    invalidateDetails(jobs?: ReadonlySet<string>) {
      for (const listener of details) listener(jobs)
    },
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
    async submit(order: Order): Promise<SubmissionOutcome> {
      const { signal } = lifetime
      if (draft.peek().parts?.some(isPending))
        return {
          kind: 'rejected',
          message: 'Finish or cancel each part before continuing.',
        }
      if (!available())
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
          const submitted = latest?.job?.id && revisionFor(latest)
          if (!submitted || signal.aborted)
            return {
              kind: 'rejected',
              message:
                'Could not verify the latest job revision. Nothing was submitted. Try again.',
            }
          if (
            draft.peek() !== base ||
            base.order !== order ||
            base.jobId !== order.jobId ||
            submitted.jobId !== order.jobId ||
            submitted.parts[0].project.id !== order.parts[0]?.project?.id ||
            submitted.jobVersionId !== base.jobVersionId
          )
            return {
              kind: 'rejected',
              message:
                'This job has changed. Cancel this revision and reopen the job in Manufacturing to start from its latest version.',
            }
          if (sameRevisionParts(submitted.parts, order.parts))
            return {
              kind: 'rejected',
              message:
                'Nothing changed. Edit a part or its drawings before submitting a revision.',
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
          const row = summary({
            ...outcome,
            project_id: order.parts[0].project.id,
            part_count: order.parts.length,
          })
          row.submittedFile = outcome.submittedFile
          row.createdAt = history
            .peek()
            .find((job) => job.id === row.id)?.createdAt
          history.value = [
            row,
            ...history.peek().filter((job) => job.id !== outcome.id),
          ]
          if (row.jobVersionId)
            return { ...outcome, detail: loadSubmissionDetail(row) }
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
