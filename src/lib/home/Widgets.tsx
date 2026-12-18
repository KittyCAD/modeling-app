import { useSignals } from '@preact/signals-react/runtime'
import type { ReactNode } from 'react'
import { useOpenWorkspace } from '@src/lib/home/openWorkspace'
import { useApp } from '@src/lib/boot'
import {
  factoryJobsFacet,
  factoryJobsNoticeFacet,
} from '@src/lib/home/registry/contract'
import styles from './Widgets.module.css'

function RecentWork({
  children,
  startLabel,
  start,
  beforeActions,
  startAction = (
    <button type="button" className={styles.action} onClick={start}>
      {startLabel}
    </button>
  ),
  browseLabel,
  browse,
}: {
  children: ReactNode
  startLabel: string
  start: () => void
  beforeActions?: ReactNode
  startAction?: ReactNode
  browseLabel: string
  browse: () => void
}) {
  return (
    <div className={styles.body}>
      {children && <div className={styles.list}>{children}</div>}
      {beforeActions}
      <div className={styles.footer}>
        {startAction}
        <button type="button" className={styles.action} onClick={browse}>
          {browseLabel}
        </button>
      </div>
    </div>
  )
}

const tones = {
  active: 'text-river-80 dark:text-river-30',
  pending: 'text-warn-80 dark:text-warn-30',
  complete: 'text-succeed-80 dark:text-succeed-30',
}

export function ManufactureWidget({
  children,
  startAction,
}: {
  children?: ReactNode
  startAction?: ReactNode
}) {
  useSignals()
  const open = useOpenWorkspace('Manufacture')
  const { registry } = useApp()
  const jobs = registry.observe(factoryJobsFacet).value
  const notice = registry.observe(factoryJobsNoticeFacet).value
  return (
    <RecentWork
      beforeActions={children}
      startLabel="Submit Factory Job"
      start={() => open({ action: 'new-job' })}
      startAction={startAction}
      browseLabel="Recent Jobs"
      browse={() => open()}
    >
      {jobs.length ? (
        jobs.map((job) => (
          <button
            type="button"
            key={job.id}
            title={job.title}
            className={`${styles.action} flex shrink-0 items-center justify-between gap-2`}
            onClick={() => open({ job: job.id })}
          >
            <span className="max-w-full truncate">{job.title}</span>
            <span
              className={`max-w-full shrink-0 ${job.tone ? tones[job.tone] : 'text-2'}`}
            >
              {job.status}
            </span>
          </button>
        ))
      ) : children && !notice ? null : (
        <p className="p-2 text-2">{notice ?? 'No recent jobs.'}</p>
      )}
    </RecentWork>
  )
}
