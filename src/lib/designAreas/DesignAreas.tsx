import { useSignals } from '@preact/signals-react/runtime'
import { useApp } from '@src/lib/boot'
import { useOpenWorkspace } from '@src/lib/home/openWorkspace'
import { useManufactureHandoff } from '@src/lib/manufacturing/handoff'
import { reportRejection } from '@src/lib/trap'
import { useInterfaceShortcuts } from '@src/lib/home/interfaceShortcuts'
import {
  factoryJobsFacet,
  factoryJobsNoticeFacet,
  type FactoryJob,
} from '@src/lib/home/registry/contract'
import {
  type GlobalAreaProps,
  workspaceAreasFacet,
} from '@src/lib/workspaces/registry/contract'
import { routerService } from '@src/registry/contracts/router'
import { ListSearch } from '@src/lib/designAreas/ListSearch'
import { useListSort } from '@src/lib/designAreas/ListSort'
import { ActionButton } from '@src/components/ActionButton'
import { useEffect, useRef, useState } from 'react'
import { CustomIcon, type CustomIconName } from '@src/components/CustomIcon'
import { isDesktop } from '@src/lib/isDesktop'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import styles from './DesignAreas.module.css'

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

const samples = [
  {
    id: 1048,
    submitted: Date.parse('2026-12-15'),
    modified: Date.parse('2026-12-16'),
    name: 'Slotted bracket',
    status: 'In review',
    ...tones.pending,
    thumbnail: 'bracket-with-slot',
  },
  {
    id: 1045,
    submitted: Date.parse('2026-12-10'),
    modified: Date.parse('2026-12-17'),
    name: 'Fan housing',
    status: 'In production',
    ...tones.active,
    thumbnail: 'axial-fan',
  },
  {
    id: 1039,
    submitted: Date.parse('2026-12-03'),
    modified: Date.parse('2026-12-11'),
    name: 'Bearing mount',
    status: 'Shipped',
    ...tones.complete,
    thumbnail: 'pillow-block-bearing',
  },
] as const

function DashboardButton({
  onClick,
  label,
  icon,
  primary = false,
  size = 'md',
}: {
  onClick?: () => void
  label: string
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

function jobLabel(id: string | number) {
  return typeof id === 'number' ? 'Job #' + id : 'Factory job'
}

function liveJob(job: FactoryJob) {
  return {
    id: job.id,
    name: job.title,
    submitted: Date.parse(job.createdAt ?? ''),
    modified: Date.parse(job.updatedAt ?? ''),
    status: job.status,
    ...tones[job.tone ?? 'active'],
  }
}

export function ManufacturingArea(props: GlobalAreaProps) {
  useSignals()
  const { registry } = useApp()
  const params = new URLSearchParams(
    registry.optional(routerService)?.location.value.search
  )
  // Job links still need the detail reader when Recent Jobs is outside the preset.
  const workspace = params.get('workspace')
  if (
    (workspace === 'manufacture' ||
      workspace === 'manufacture-project' ||
      workspace === 'manufacture-kcl' ||
      workspace === 'manufacture-file') &&
    (params.get('job') || params.get('action') === 'recent-jobs')
  ) {
    const history = registry
      .observe(workspaceAreasFacet)
      .value.find((area) => area.id === 'factory.history')
    if (history?.scope === 'global') return <history.Component {...props} />
  }
  return <Manufacturing />
}

export function Manufacturing() {
  useSignals()
  const { registry } = useApp()
  const open = useOpenWorkspace('Manufacture')
  const handoff = useManufactureHandoff()
  const { account, available } = handoff
  const notice = registry.observe(factoryJobsNoticeFacet).value
  const live = registry.observe(factoryJobsFacet).value
  const [preview, setPreview] = useState<'sample' | 'empty'>()
  const jobs: readonly (
    | (typeof samples)[number]
    | ReturnType<typeof liveJob>
  )[] =
    preview === 'sample'
      ? samples
      : preview === 'empty'
        ? []
        : live.map(liveJob)
  const openWorkspace = available ? () => open() : undefined
  const start = available ? handoff.start : undefined
  const failed = !preview && account?.failed.value
  const next = !preview && account?.nextPage.value
  const retry = failed && account?.refresh
  const recovery = retry ? (
    <DashboardButton
      size="sm"
      label="Retry loading jobs"
      onClick={() => void retry().catch(reportRejection)}
    />
  ) : next && account ? (
    <DashboardButton
      size="sm"
      label="Load more jobs"
      onClick={
        account.loading.value ? undefined : () => void account.refresh(next)
      }
    />
  ) : !preview &&
    available &&
    account &&
    account.history.value.length > live.length ? (
    <DashboardButton
      size="sm"
      label="View all jobs"
      onClick={handoff.history}
    />
  ) : null
  const [query, setQuery] = useState('')
  const search = query.trim().toLocaleLowerCase()
  const matches = search
    ? jobs.filter((job) =>
        [
          jobLabel(job.id),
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
  const { sorted, list, controls, resetScroll } = useListSort(
    matches,
    preview ? (job) => Number(job.id) : undefined
  )
  const screenshots = `${isDesktop() ? '.' : ''}/kcl-samples/screenshots`
  const empty = !jobs.length
  const [expandedId, setExpandedId] = useState<number | string>()
  const actionBar = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (expandedId !== undefined)
      actionBar.current?.scrollIntoView?.({ block: 'nearest' })
  }, [expandedId])
  return (
    <>
      <AreaMenu>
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
      </AreaMenu>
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
              {!preview && notice
                ? notice
                : next
                  ? 'More jobs available'
                  : 'Want to manufacture a part?'}
            </h2>
            <div className="flex flex-wrap justify-center gap-3">
              {recovery}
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
                      {'thumbnail' in job ? (
                        <img
                          src={`${screenshots}/${job.thumbnail}.png`}
                          alt=""
                        />
                      ) : (
                        <CustomIcon
                          name="factory"
                          className="m-auto w-7 text-2"
                          aria-hidden
                        />
                      )}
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
                        {jobLabel(job.id)}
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
                    <div ref={actionBar} className="flex justify-end p-2 pt-1">
                      <DashboardButton
                        primary
                        size="sm"
                        onClick={
                          available && typeof job.id === 'string'
                            ? () => handoff.showJob(String(job.id))
                            : undefined
                        }
                        label="View Job Details"
                      />
                    </div>
                  )}
                </li>
              ))}
            </ul>
            {recovery && (
              <div className="flex flex-wrap items-center justify-center gap-2 text-xs">
                {failed && <span role="alert">{notice}</span>}
                {recovery}
              </div>
            )}
          </div>
        )}
      </section>
    </>
  )
}

export function Interface() {
  const shortcuts = useInterfaceShortcuts()
  return (
    <section
      aria-label="Interface"
      className={`${styles.body} bg-default text-default`}
    >
      <div className={styles.shortcutScroll}>
        <div className={`${styles.content} ${styles.shortcuts}`}>
          {shortcuts.map(({ label, icon, onClick }) => (
            <DashboardButton
              size="lg"
              key={label}
              label={label}
              icon={icon}
              onClick={onClick}
            />
          ))}
        </div>
      </div>
    </section>
  )
}
