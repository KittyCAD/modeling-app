import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon, type CustomIconName } from '@src/components/CustomIcon'
import { useSignals } from '@preact/signals-react/runtime'
import { WorkspaceIntro } from '@src/lib/workspaces/WorkspaceIntro'
import { ListSearch } from '@src/lib/designAreas/ListSearch'
import { useListSort } from '@src/lib/designAreas/ListSort'
import { useOpenManufacture } from '@src/lib/manufacturing/openWorkspace'
import type { RecentJob } from '@src/lib/manufacturing/account'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { listStyles as styles } from '@src/lib/designAreas/listStyles'

const timestampFormat = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  second: '2-digit',
  timeZoneName: 'short',
})

const tones = {
  new: { icon: 'stopwatch', statusColor: 'status-iris' },
  pending: {
    icon: 'stopwatch',
    statusColor: 'status-slate',
  },
  active: {
    icon: 'gear',
    statusColor: 'status-production',
  },
  complete: {
    icon: 'exportModel',
    statusColor: 'status-pine',
  },
} as const

export function JobStatus({
  job,
  inList = false,
}: {
  job: Pick<RecentJob, 'status' | 'tone'>
  inList?: boolean
}) {
  const { icon, statusColor: color } = tones[job.tone ?? 'active']
  return (
    <span
      className={`flex items-center gap-1 rounded-full px-2 py-1 text-xs font-medium ${color} ${inList ? styles.jobStatus : ''}`}
    >
      <CustomIcon name={icon} className="w-4 shrink-0" aria-hidden="true" />
      {job.status}
    </span>
  )
}

function DashboardButton({
  onClick,
  label,
  shortLabel,
  icon,
  primary = false,
  size = 'md',
}: {
  onClick: () => void
  label: string
  shortLabel?: string
  primary?: boolean
  size?: 'sm' | 'md' | 'lg'
  icon?: CustomIconName
}) {
  return (
    <ActionButton
      Element="button"
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      variant={primary ? 'primary' : 'secondary'}
      size={size}
    >
      {icon && <CustomIcon name={icon} aria-hidden="true" />}
      <span>{shortLabel ?? label}</span>
    </ActionButton>
  )
}

export function jobTimestamp(value: number) {
  if (!Number.isFinite(value)) return
  return {
    iso: new Date(value).toISOString(),
    text: timestampFormat.format(value),
  }
}

function JobDate({
  label,
  timestamp,
}: {
  label: string
  timestamp: ReturnType<typeof jobTimestamp>
}) {
  if (!timestamp) return null
  return (
    <div>
      <dt className="text-2">{label}</dt>
      <dd>
        <time dateTime={timestamp.iso}>{timestamp.text}</time>
      </dd>
    </div>
  )
}

function liveJob(job: RecentJob) {
  return {
    summary: job,
    id: job.id,
    name: job.title,
    submitted: Date.parse(job.createdAt ?? ''),
    modified: Date.parse(job.updatedAt ?? ''),
    status: job.status,
    tone: job.tone,
  }
}

export function Manufacturing({
  inWorkspace = false,
  placementId,
  history,
  notice,
}: {
  inWorkspace?: boolean
  placementId?: string
  notice?: string
  history?: {
    jobs: readonly RecentJob[]
    hasMore?: boolean
    refresh: ReactNode
    footer: ReactNode
    project: (job: RecentJob) => ReactNode
    viewJob?: (id: string) => void
    resume?: () => void
  }
}) {
  useSignals()
  const open = useOpenManufacture()
  const jobs = history?.jobs.map(liveJob) ?? []
  function viewJob(job: RecentJob) {
    if (!job.projectId && history?.viewJob) return history.viewJob(job.id)
    open({ job: job.id, projectId: job.projectId, select: history?.viewJob })
  }
  const openWorkspace = () => open()
  const start = () => open({ action: 'new-job', placementId })
  const [query, setQuery] = useState('')
  const search = query.trim().toLocaleLowerCase()
  const datedJobs = jobs.map((job) => {
    const submittedAt = jobTimestamp(job.submitted)
    const updatedAt = jobTimestamp(job.modified)
    return { ...job, submittedAt, updatedAt }
  })
  const matches = search
    ? datedJobs.filter((job) =>
        [
          `Job #${job.id}`,
          `Job ${job.id}`,
          `Job ID: ${job.id}`,
          job.name,
          job.submittedAt ? `Submitted ${job.submittedAt.text}` : '',
          job.updatedAt ? `Last Updated ${job.updatedAt.text}` : '',
          job.updatedAt ? `Last edited ${job.updatedAt.text}` : '',
          job.status,
        ].some((field) => field.toLocaleLowerCase().includes(search))
      )
    : datedJobs
  const { sorted, list, controls, resetScroll } = useListSort(matches)
  const empty = !jobs.length
  const footer = history?.footer
  const resume = history?.resume && (
    <DashboardButton
      onClick={history.resume}
      label="Resume draft"
      icon="clipboardCheckmark"
    />
  )
  const emptyActions = (
    <>
      {resume}
      <DashboardButton
        primary
        onClick={start}
        label="Submit a New Job"
        icon="plus"
      />
      {!inWorkspace && (
        <DashboardButton
          onClick={openWorkspace}
          label="Manufacturing Workspace"
          icon="arrowRight"
        />
      )}
    </>
  )
  const [expandedId, setExpandedId] = useState<string>()
  const actionBar = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (expandedId !== undefined)
      actionBar.current?.scrollIntoView?.({ block: 'nearest' })
  }, [expandedId])
  return (
    <>
      <AreaMenu>{history?.refresh}</AreaMenu>
      <section
        aria-label="Manufacturing"
        className={`${styles.body} bg-default text-default`}
      >
        {empty ? (
          <div className="grid min-h-full grid-rows-[1fr_auto]">
            <WorkspaceIntro
              artwork={
                notice ? (
                  <CustomIcon
                    name="factory"
                    aria-hidden="true"
                    className="w-10 text-2"
                  />
                ) : undefined
              }
              heading={notice || 'Get a quote for CNC machining.'}
              newSince="2026-12-20T17:10:00Z"
            >
              {emptyActions}
            </WorkspaceIntro>
            {footer && <div className="px-2.5 pb-1.5">{footer}</div>}
          </div>
        ) : (
          <div
            className={`${styles.content} ${styles.compact} ${styles.listArea}`}
          >
            <div className={`${styles.heading} ${styles.toolbar}`}>
              {controls}
              <ListSearch
                label="Search manufacturing jobs"
                query={query}
                onChange={(value) => {
                  setExpandedId(undefined)
                  setQuery(value)
                  resetScroll()
                }}
              />
              <div className={styles.jobActions}>
                {resume}
                {!inWorkspace && (
                  <DashboardButton
                    size="sm"
                    onClick={openWorkspace}
                    label="Manufacturing Workspace"
                    shortLabel="Workspace"
                    icon="arrowRight"
                  />
                )}
                <DashboardButton
                  size="sm"
                  primary
                  onClick={start}
                  label="Submit a New Job"
                  shortLabel="New Job"
                  icon="plus"
                />
              </div>
            </div>
            {!matches.length && (
              <p className="text-2" role="status">
                No matching jobs
                {history?.hasMore && (
                  <span>
                    {inWorkspace
                      ? ' in the loaded list. Select Load more to search older jobs.'
                      : ' in the loaded list. Open the Manufacturing Workspace to search older jobs.'}
                  </span>
                )}
              </p>
            )}
            <ul hidden={!matches.length} ref={list} className="overflow-y-auto">
              {sorted.map((job) => (
                <li
                  key={job.id}
                  className={styles.entry}
                  data-expanded={expandedId === job.id}
                >
                  <div className={`${styles.row} ${styles.jobRow}`}>
                    <span className={`${styles.thumbnail} bg-2`}>
                      <CustomIcon
                        name="factory"
                        className="m-auto w-5 text-2"
                        aria-hidden
                      />
                    </span>
                    <button
                      type="button"
                      className={`${styles.rowToggle} ${styles.jobDetails} text-sm font-medium`}
                      aria-expanded={expandedId === job.id}
                      onClick={() =>
                        setExpandedId(
                          expandedId === job.id ? undefined : job.id
                        )
                      }
                    >
                      <span className="block">{job.name}</span>
                    </button>
                    <dl className={`${styles.jobDates} text-xs tabular-nums`}>
                      <JobDate label="Submitted" timestamp={job.submittedAt} />
                      <JobDate label="Last edited" timestamp={job.updatedAt} />
                    </dl>
                    <JobStatus job={job} inList />
                    <CustomIcon
                      name={expandedId === job.id ? 'caretUp' : 'caretDown'}
                      aria-hidden="true"
                      className="size-4 text-2 [grid-area:caret]"
                    />
                  </div>
                  {expandedId === job.id && (
                    <div
                      ref={actionBar}
                      className="flex flex-col gap-2 p-2 pt-1"
                    >
                      <span className="break-all text-xs text-2">
                        Job ID: {job.id}
                      </span>
                      {history?.project(job.summary)}
                      <div className="flex justify-end">
                        <DashboardButton
                          primary
                          size="sm"
                          onClick={() => viewJob(job.summary)}
                          label="View Job Details"
                        />
                      </div>
                    </div>
                  )}
                </li>
              ))}
            </ul>
            {footer}
          </div>
        )}
      </section>
    </>
  )
}
