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

import {
  type FactoryDraft,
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
  let listing: AbortController | undefined
  async function refresh(pageToken?: string) {
    listing?.abort()
    listing = new AbortController()
    const signal = AbortSignal.any([lifetime.signal, listing.signal])
    const client = clientFor(signal)
    loading.value = true
    failed.value = false
    try {
      // Refresh the loaded rows in one request without walking the whole history.
      const limit = pageToken
        ? 30
        : Math.min(100, Math.max(30, history.peek().length))
      const params = { client, limit, page_token: pageToken }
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
  // A successful POST identifies the revision but omits its timestamps.
  async function loadSubmissionDates(row: RecentJob) {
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
      if (lifetime.signal.aborted || !row.submitted) return
      history.value = history
        .peek()
        .map((job) =>
          sameSubmission(row, job) ? { ...job, submitted: row.submitted } : job
        )
    },
    nextPage,
    detail,
    async previousParts(jobId: string, versionId: string, signal: AbortSignal) {
      const listVersions = org
        ? factory.list_org_factory_job_versions
        : factory.list_user_factory_job_versions
      const { items } = await listVersions({
        client: clientFor(AbortSignal.any([lifetime.signal, signal])),
        job_id: jobId,
        limit: 2,
        sort_by: 'created_at_descending',
      })
      const [current, previous] = items
      // A newer submission may have landed after we fetched details.
      if (
        current?.id !== versionId ||
        !previous?.id ||
        previous.id === versionId
      )
        return
      return previous.submitted_inputs?.parts
    },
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
          row.submitted = outcome.submitted
          row.createdAt = history
            .peek()
            .find((job) => job.id === row.id)?.createdAt
          history.value = [
            row,
            ...history.peek().filter((job) => job.id !== outcome.id),
          ]
          if (row.jobVersionId) void loadSubmissionDates(row)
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
