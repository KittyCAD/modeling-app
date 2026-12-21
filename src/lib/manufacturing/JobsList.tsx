import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon, type CustomIconName } from '@src/components/CustomIcon'
import { useSignals } from '@preact/signals-react/runtime'
import { ListSearch } from '@src/lib/designAreas/ListSearch'
import { useListSort } from '@src/lib/designAreas/ListSort'
import { useOpenManufacture } from '@src/lib/manufacturing/openWorkspace'
import type { RecentJob } from '@src/lib/manufacturing/account'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { listStyles as styles } from '@src/lib/designAreas/listStyles'

const jobDate = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeZone: 'UTC',
})

const tones = {
  pending: {
    icon: 'stopwatch',
    statusColor: 'bg-warn-30/15 text-amber-800 dark:text-warn-20',
  },
  active: {
    icon: 'gear',
    statusColor: 'bg-blue-500/10 text-blue-800 dark:text-blue-300',
  },
  complete: {
    icon: 'exportModel',
    statusColor: 'bg-succeed-40/10 text-green-800 dark:text-succeed-20',
  },
} as const

function DashboardButton({
  onClick,
  label,
  icon,
  primary = false,
  size = 'md',
}: {
  onClick: () => void
  label: string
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
      <span>{label}</span>
    </ActionButton>
  )
}

function JobDate({ label, value }: { label: string; value: number }) {
  if (!Number.isFinite(value)) return null
  return (
    <div>
      <dt className="text-2">{label}</dt>
      <dd>
        <time dateTime={new Date(value).toISOString().slice(0, 10)}>
          {jobDate.format(value)}
        </time>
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
    ...tones[job.tone ?? 'active'],
  }
}

export function Manufacturing({
  history,
  notice,
}: {
  notice?: string
  history?: {
    jobs: readonly RecentJob[]
    refresh: ReactNode
    footer: ReactNode
    project: (job: RecentJob) => ReactNode
    viewJob?: (id: string) => void
  }
}) {
  useSignals()
  const open = useOpenManufacture()
  const jobs = history?.jobs.map(liveJob) ?? []
  const viewJob = history?.viewJob ?? ((job: string) => open({ job }))
  const openWorkspace = () => open()
  const start = () => open({ action: 'new-job' })
  const [query, setQuery] = useState('')
  const search = query.trim().toLocaleLowerCase()
  const matches = search
    ? jobs.filter((job) =>
        [
          `Job #${job.id}`,
          job.name,
          Number.isFinite(job.submitted)
            ? `Submitted ${jobDate.format(job.submitted)}`
            : '',
          Number.isFinite(job.modified)
            ? `Last Updated ${jobDate.format(job.modified)}`
            : '',
          job.status,
        ].some((field) => field.toLocaleLowerCase().includes(search))
      )
    : jobs
  const { sorted, list, controls, resetScroll } = useListSort(matches)
  const empty = !jobs.length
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
          <div className="flex min-h-full flex-col items-center justify-center gap-3 p-3 text-center">
            <CustomIcon
              name="factory"
              aria-hidden="true"
              className="w-10 text-2"
            />
            <h2 className="text-sm font-medium">
              {notice ? notice : 'Want to manufacture a part?'}
            </h2>
            <div className="flex flex-wrap justify-center gap-3">
              <DashboardButton
                primary
                onClick={start}
                label="Submit a New Job"
                icon="plus"
              />
              <DashboardButton
                onClick={openWorkspace}
                label="Manufacturing Workspace"
                icon="arrowRight"
              />
            </div>
            {history?.footer}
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
                <DashboardButton
                  size="sm"
                  onClick={openWorkspace}
                  label="Manufacturing Workspace"
                  icon="arrowRight"
                />
                <DashboardButton
                  size="sm"
                  primary
                  onClick={start}
                  label="Submit a New Job"
                  icon="plus"
                />
              </div>
            </div>
            {!matches.length && (
              <p className="text-2" role="status">
                No matching jobs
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
                        className="m-auto w-7 text-2"
                        aria-hidden
                      />
                    </span>
                    <button
                      type="button"
                      className={`${styles.rowToggle} ${styles.jobDetails} text-xs`}
                      aria-expanded={expandedId === job.id}
                      onClick={() =>
                        setExpandedId(
                          expandedId === job.id ? undefined : job.id
                        )
                      }
                    >
                      <span className="block text-2 tabular-nums">
                        Zoo Manufacturing
                      </span>
                      <span className="block">{job.name}</span>
                    </button>
                    <dl className={`${styles.jobDates} text-xs tabular-nums`}>
                      <JobDate label="Submitted" value={job.submitted} />
                      <JobDate label="Last Updated" value={job.modified} />
                    </dl>
                    <span
                      className={`${styles.jobStatus} flex items-center gap-1 rounded-full px-2 py-1 text-xs font-medium ${job.statusColor}`}
                    >
                      <CustomIcon
                        name={job.icon}
                        className="w-4 shrink-0"
                        aria-hidden="true"
                      />
                      {job.status}
                    </span>
                  </div>
                  {expandedId === job.id && (
                    <div
                      ref={actionBar}
                      className="flex flex-col gap-2 p-2 pt-1"
                    >
                      {history?.project(job.summary)}
                      <div className="flex justify-end">
                        <DashboardButton
                          primary
                          size="sm"
                          onClick={() => viewJob(job.id)}
                          label="View Job Details"
                        />
                      </div>
                    </div>
                  )}
                </li>
              ))}
            </ul>
            {history?.footer}
          </div>
        )}
      </section>
    </>
  )
}
