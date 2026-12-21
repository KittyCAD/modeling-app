import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon, type CustomIconName } from '@src/components/CustomIcon'
import { useSignals } from '@preact/signals-react/runtime'
import { isDesktop } from '@src/lib/isDesktop'
import { WorkspaceIntro } from '@src/lib/home/WorkspaceIntro'
import { ListSearch } from '@src/lib/designAreas/ListSearch'
import { useListSort } from '@src/lib/designAreas/ListSort'
import { useOpenManufacture } from '@src/lib/manufacturing/openWorkspace'
import type { RecentJob } from '@src/lib/manufacturing/account'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { listStyles as styles } from '@src/lib/designAreas/listStyles'

const jobDate = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
})

const combinedDateLabel = 'Submitted and updated'

const tones = {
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
  const { icon, statusColor } = tones[job.tone ?? 'active']
  const color = job.status === 'New' ? 'status-iris' : statusColor
  return (
    <span
      className={`flex items-center gap-1 rounded-full px-2 py-1 text-xs font-medium ${color} ${inList ? styles.jobStatus : ''}`}
    >
      {inList && (
        <CustomIcon name={icon} className="w-4 shrink-0" aria-hidden="true" />
      )}
      {job.status}
    </span>
  )
}

const samples = [
  {
    id: 1048,
    submitted: Date.parse('2026-12-15T00:00:00'),
    modified: Date.parse('2026-12-16T00:00:00'),
    name: 'Slotted bracket',
    status: 'In review',
    tone: 'pending',
    thumbnail: 'bracket-with-slot',
  },
  {
    id: 1045,
    submitted: Date.parse('2026-12-10T00:00:00'),
    modified: Date.parse('2026-12-17T00:00:00'),
    name: 'Fan housing',
    status: 'In production',
    tone: 'active',
    thumbnail: 'axial-fan',
  },
  {
    id: 1039,
    submitted: Date.parse('2026-12-03T00:00:00'),
    modified: Date.parse('2026-12-11T00:00:00'),
    name: 'Bearing mount',
    status: 'Shipped',
    tone: 'complete',
    thumbnail: 'pillow-block-bearing',
  },
] as const

function DashboardButton({
  onClick,
  label,
  shortLabel,
  icon,
  primary = false,
  size = 'md',
}: {
  onClick?: () => void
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
      aria-disabled={onClick ? undefined : true}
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

function jobDay(value: number) {
  if (!Number.isFinite(value)) return
  return {
    iso: new Date(value).toISOString(),
    text: jobDate.format(value),
  }
}

function JobDate({
  label,
  day,
}: {
  label: string
  day: ReturnType<typeof jobDay>
}) {
  if (!day) return null
  return (
    <div>
      <dt className="text-2">{label}</dt>
      <dd>
        <time dateTime={day.iso}>{day.text}</time>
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
  debug = false,
  history,
  notice,
}: {
  inWorkspace?: boolean
  debug?: boolean
  notice?: string
  history?: {
    jobs: readonly RecentJob[]
    hasMore?: boolean
    refresh: ReactNode
    footer: ReactNode
    project: (job: RecentJob) => ReactNode
    viewJob?: (id: string) => void
  }
}) {
  useSignals()
  const open = useOpenManufacture()
  const live = history?.jobs ?? []
  const [previewMode, setPreview] = useState<'sample' | 'empty'>()
  const preview = debug ? previewMode : undefined
  const jobs: readonly (
    | (typeof samples)[number]
    | ReturnType<typeof liveJob>
  )[] =
    preview === 'sample'
      ? samples
      : preview === 'empty'
        ? []
        : live.map(liveJob)
  const viewJob = history?.viewJob ?? ((job: string) => open({ job }))
  const openWorkspace = () => open()
  const start = () => open({ action: 'new-job' })
  const [query, setQuery] = useState('')
  const search = query.trim().toLocaleLowerCase()
  const datedJobs = jobs.map((job) => {
    const submittedDay = jobDay(job.submitted)
    const updatedDay = jobDay(job.modified)
    const combinedDay =
      submittedDay?.text === updatedDay?.text ? submittedDay : undefined
    return { ...job, submittedDay, updatedDay, combinedDay }
  })
  const matches = search
    ? datedJobs.filter((job) =>
        [
          `Job #${job.id}`,
          `Job ${job.id}`,
          job.name,
          job.submittedDay ? `Submitted ${job.submittedDay.text}` : '',
          job.updatedDay ? `Last Updated ${job.updatedDay.text}` : '',
          job.combinedDay ? `${combinedDateLabel} ${job.combinedDay.text}` : '',
          job.status,
        ].some((field) => field.toLocaleLowerCase().includes(search))
      )
    : datedJobs
  const { sorted, list, controls, resetScroll } = useListSort(
    matches,
    preview ? (job) => Number(job.id) : undefined
  )
  const screenshots = `${isDesktop() ? '.' : ''}/kcl-samples/screenshots`
  const empty = !jobs.length
  const visibleNotice = preview ? undefined : notice
  const footer = !preview && history?.footer
  const emptyActions = (
    <>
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
  const [expandedId, setExpandedId] = useState<number | string>()
  const actionBar = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (expandedId !== undefined)
      actionBar.current?.scrollIntoView?.({ block: 'nearest' })
  }, [expandedId])
  return (
    <>
      <AreaMenu>
        {!preview && history?.refresh}
        {debug && (
          <ActionButton
            Element="button"
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setQuery('')
              setExpandedId(undefined)
              setPreview(
                !preview ? 'sample' : preview === 'sample' ? 'empty' : undefined
              )
            }}
          >
            {!preview
              ? 'Show sample jobs'
              : preview === 'sample'
                ? 'Show empty state'
                : 'Show my jobs'}
          </ActionButton>
        )}
      </AreaMenu>
      <section
        aria-label="Manufacturing"
        className={`${styles.body} bg-default text-default`}
      >
        {empty && visibleNotice ? (
          <div className="flex min-h-full flex-col items-center justify-center gap-3 p-3 text-center">
            <CustomIcon
              name="factory"
              aria-hidden="true"
              className="w-10 text-2"
            />
            <h2 className="text-sm font-medium">{visibleNotice}</h2>
            <div className="flex flex-wrap justify-center gap-3">
              {emptyActions}
            </div>
            {footer}
          </div>
        ) : empty ? (
          <div className="grid min-h-full grid-rows-[1fr_auto]">
            <WorkspaceIntro
              heading="Get a quote for CNC machining."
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
                {!preview && history?.hasMore && (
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
                      {'thumbnail' in job ? (
                        <img
                          src={`${screenshots}/${job.thumbnail}.png`}
                          alt=""
                        />
                      ) : (
                        <CustomIcon
                          name="factory"
                          className="w-5 text-2"
                          aria-hidden
                        />
                      )}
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
                      {typeof job.id === 'number' && (
                        <span className="block text-xs font-normal text-2 tabular-nums">
                          Job #{job.id}
                        </span>
                      )}
                      <span className="block">{job.name}</span>
                    </button>
                    <dl className={`${styles.jobDates} text-xs tabular-nums`}>
                      <JobDate
                        label={
                          job.combinedDay ? combinedDateLabel : 'Submitted'
                        }
                        day={job.submittedDay}
                      />
                      {!job.combinedDay && (
                        <JobDate label="Updated" day={job.updatedDay} />
                      )}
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
                      {'summary' in job && history?.project(job.summary)}
                      <div className="flex justify-end">
                        <DashboardButton
                          primary
                          size="sm"
                          onClick={
                            'summary' in job ? () => viewJob(job.id) : undefined
                          }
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
