import type { FactoryCustomerJobDetail } from '@kittycad/lib'
import { useSignals } from '@preact/signals-react/runtime'
import { useEffect, useState } from 'react'
import { validate } from 'uuid'
import { CustomIcon } from '@src/components/CustomIcon'
import { useApp } from '@src/lib/boot'
import {
  type FactoryAccount,
  type RecentJob,
  summary,
} from '@src/lib/manufacturing/account'
import { Portal } from '@src/lib/manufacturing/Portal'
import { factoryService } from '@src/lib/manufacturing/registry/contract'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import { routerService } from '@src/registry/contracts/router'
import styles from './Factory.module.css'

function JobDate({ value }: { value?: string }) {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.valueOf())) return null
  return (
    <time dateTime={value} title={date.toLocaleString()}>
      {date.toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })}
    </time>
  )
}

function JobSummary({ job }: { job: RecentJob }) {
  return (
    <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
      <strong title={job.id} className="truncate font-medium">
        {job.title}
      </strong>
      <span className={styles.status} data-tone={job.tone}>
        {job.status}
      </span>
    </div>
  )
}

// The current customer endpoint returns JSON fields. Older SDK types describe
// specs as a string, so only render known scalar fields from an object.
function specifications(specs: unknown) {
  if (!specs || typeof specs !== 'object') return []
  return Object.entries(specs).flatMap(([key, value]) => {
    if (
      !['material', 'finish', 'quantity', 'needed_by', 'notes'].includes(key) ||
      (typeof value !== 'string' && typeof value !== 'number') ||
      value === ''
    )
      return []
    return [{ label: key.replaceAll('_', ' '), value }]
  })
}

function JobDetail({
  id,
  account,
  back,
}: {
  id: string
  account: FactoryAccount
  back: () => void
}) {
  const [detail, setDetail] = useState<FactoryCustomerJobDetail>()
  const [failed, setFailed] = useState(false)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setFailed(false)
    account
      .detail(id, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return
        if (result.job?.id === id) setDetail(result)
        else setFailed(true)
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true)
      })
    return () => controller.abort()
  }, [account, id, attempt])
  const version = detail?.current_version
  return (
    <div className={styles.stack}>
      <button
        className="m-0 inline-flex items-center gap-1 self-start border-0 bg-transparent p-0 text-sm text-primary"
        type="button"
        onClick={back}
      >
        <CustomIcon name="arrowLeft" className="h-4 w-4" aria-hidden />
        All jobs
      </button>
      {detail ? (
        <>
          <JobSummary job={summary(detail.job)} />
          <dl className={styles.summary}>
            <dt>Created</dt>
            <dd>
              <JobDate value={detail.job.created_at} />
            </dd>
            <dt>Updated</dt>
            <dd>
              <JobDate value={detail.job.updated_at} />
            </dd>
            {version?.file_names.length ? (
              <>
                <dt>Files</dt>
                <dd>{version.file_names.join(', ')}</dd>
              </>
            ) : null}
            {specifications(version?.specs).map(({ label, value }) => (
              <div key={label} className="contents">
                <dt className="first-letter:uppercase">{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
            {detail.quote && (
              <>
                <dt>Quote expires</dt>
                <dd>
                  <JobDate value={detail.quote.expires_at} />
                </dd>
              </>
            )}
          </dl>
        </>
      ) : failed ? (
        <div role="alert" className={styles.stack}>
          Could not load this job.
          <button
            type="button"
            className={styles.secondary}
            onClick={() => retry(attempt + 1)}
          >
            Try again
          </button>
        </div>
      ) : (
        <span role="status">Loading job…</span>
      )}
      <Portal job={id} />
    </div>
  )
}

function History({
  account,
  initial,
}: {
  account: FactoryAccount
  initial?: string
}) {
  useSignals()
  const [selected, select] = useState(initial)
  const jobs = account.history.value
  const loading = account.loading.value
  const next = account.nextPage.value
  useEffect(() => {
    const refresh = () => {
      if (!document.hidden && !account.loading.peek()) void account.refresh()
    }
    document.addEventListener('visibilitychange', refresh)
    return () => document.removeEventListener('visibilitychange', refresh)
  }, [account])

  return (
    <div key={selected} className={styles.area}>
      <div className={styles.history}>
        {selected ? (
          <JobDetail
            id={selected}
            account={account}
            back={() => select(undefined)}
          />
        ) : (
          <>
            <AreaMenu>
              <button
                type="button"
                className="m-0 rounded border-0 bg-transparent p-1 text-2 hover:bg-3 disabled:opacity-50"
                title="Refresh jobs"
                aria-label="Refresh jobs"
                disabled={loading}
                onClick={() => void account.refresh()}
              >
                <CustomIcon name="refresh" className="h-4 w-4" aria-hidden />
              </button>
            </AreaMenu>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-2">
              <span className="truncate" title={account.owner}>
                {account.owner}
              </span>
              <Portal />
            </div>
            {account.failed.value && (
              <div role="alert">Could not load jobs. Try refreshing.</div>
            )}
            {jobs.map((job) => (
              <button
                key={job.id}
                type="button"
                className={styles.job}
                onClick={() => select(job.id)}
              >
                <JobSummary job={job} />
                {job.updatedAt && (
                  <span className="text-xs text-2">
                    Updated <JobDate value={job.updatedAt} />
                  </span>
                )}
              </button>
            ))}
            {loading ? (
              <span role="status" className="text-2">
                Loading jobs…
              </span>
            ) : next ? (
              <button
                type="button"
                className={styles.secondary}
                onClick={() => void account.refresh(next)}
              >
                Load more
              </button>
            ) : (
              !jobs.length &&
              !account.failed.value && (
                <div className={styles.empty}>
                  <CustomIcon
                    name="clipboardCheckmark"
                    className="h-7 w-7"
                    aria-hidden
                  />
                  <strong className="font-medium text-default">
                    No jobs yet
                  </strong>
                  <span>
                    Submitted jobs and quote updates will appear here.
                  </span>
                </div>
              )
            )}
          </>
        )}
      </div>
    </div>
  )
}

export function RecentJobs() {
  useSignals()
  const { registry } = useApp()
  const state = registry.required(factoryService).value
  const location = registry.required(routerService).location.value
  const job = new URLSearchParams(location.search).get('job')
  const initial = job && validate(job) ? job : undefined
  return 'account' in state ? (
    <History
      key={JSON.stringify([state.generation, initial])}
      account={state.account}
      initial={initial}
    />
  ) : (
    <div role="status" className={styles.empty}>
      {state.message}
    </div>
  )
}
