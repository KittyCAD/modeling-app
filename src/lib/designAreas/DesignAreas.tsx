import { useListSort } from '@src/lib/designAreas/ListSort'
import { ActionButton } from '@src/components/ActionButton'
import { useState } from 'react'
import { CustomIcon, type CustomIconName } from '@src/components/CustomIcon'
import { isDesktop } from '@src/lib/isDesktop'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import styles from './DesignAreas.module.css'

const jobs = [
  {
    id: 1048,
    modified: Date.parse('2026-12-16'),
    name: 'Slotted bracket',
    status: 'In review',
    icon: 'stopwatch',
    thumbnail: 'bracket-with-slot',
    statusColor: 'bg-warn-30/15 text-amber-800 dark:text-warn-20',
  },
  {
    id: 1045,
    modified: Date.parse('2026-12-17'),
    name: 'Fan housing',
    status: 'In production',
    icon: 'gear',
    thumbnail: 'axial-fan',
    statusColor: 'bg-blue-500/10 text-blue-800 dark:text-blue-300',
  },
  {
    id: 1039,
    modified: Date.parse('2026-12-11'),
    name: 'Bearing mount',
    status: 'Shipped',
    icon: 'exportModel',
    thumbnail: 'pillow-block-bearing',
    statusColor: 'bg-succeed-40/10 text-green-800 dark:text-succeed-20',
  },
] as const

const shortcuts = [
  ['Create an API Token', 'plus'],
  ['Manage API Tokens', 'lockClosed'],
  ['API Activity', 'logs'],
  ['MCP Integrations', 'network'],
  ['Account Settings', 'person'],
  ['Billing', 'note'],
] as const

function PreviewButton({
  label,
  icon,
  primary = false,
  size = 'md',
}: {
  label: string
  primary?: boolean
  size?: 'sm' | 'md' | 'lg'
  icon: CustomIconName
}) {
  return (
    <ActionButton
      Element="button"
      type="button"
      aria-disabled="true"
      title={label}
      aria-label={label}
      variant={primary ? 'primary' : 'secondary'}
      size={size}
    >
      <CustomIcon name={icon} aria-hidden="true" />
      <span>{label}</span>
    </ActionButton>
  )
}

export function Manufacturing() {
  const { sorted, list, controls } = useListSort(jobs, (job) => job.id)
  const screenshots = `${isDesktop() ? '.' : ''}/kcl-samples/screenshots`
  const [empty, setEmpty] = useState(false)
  return (
    <>
      <AreaMenu>
        <ActionButton
          Element="button"
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setEmpty(!empty)}
        >
          {empty ? 'Show sample jobs' : 'Show empty state'}
        </ActionButton>
      </AreaMenu>
      <section
        aria-label="Manufacturing"
        className={`${styles.body} bg-default text-default`}
      >
        {empty ? (
          <div className="flex min-h-full flex-col items-center justify-center gap-3 p-3 text-center">
            <CustomIcon
              name="printer3d"
              aria-hidden="true"
              className="w-10 text-2"
            />
            <h2 className="text-sm font-medium">Want to manufacture a part?</h2>
            <div className="flex flex-wrap justify-center gap-3">
              <PreviewButton primary label="Submit a New Job" icon="plus" />
              <PreviewButton label="Manufacturing Portal" icon="arrowRight" />
            </div>
          </div>
        ) : (
          <div
            className={`${styles.content} ${styles.compact} ${styles.listArea}`}
          >
            <div className={`${styles.heading} ${styles.toolbar}`}>
              {controls}
              <div className={styles.jobActions}>
                <PreviewButton
                  size="sm"
                  label="Manufacturing Portal"
                  icon="arrowRight"
                />
                <PreviewButton
                  size="sm"
                  primary
                  label="Submit a New Job"
                  icon="plus"
                />
              </div>
            </div>
            <ul ref={list} className="overflow-y-auto">
              {sorted.map((job) => (
                <li key={job.id} className="border-b b-4/50 last:border-0">
                  <div className={`${styles.row} ${styles.jobRow} hover:bg-2`}>
                    <span className={`${styles.thumbnail} bg-2`}>
                      <img src={`${screenshots}/${job.thumbnail}.png`} alt="" />
                    </span>
                    <div>
                      <p className="font-medium">{job.name}</p>
                      <span className="text-xs text-2">Job #{job.id}</span>
                    </div>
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
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </>
  )
}

export function Interface() {
  return (
    <section
      aria-label="Interface"
      className={`${styles.body} bg-default text-default`}
    >
      <div className={`${styles.content} ${styles.shortcuts}`}>
        {shortcuts.map(([label, icon]) => (
          <PreviewButton size="lg" key={label} label={label} icon={icon} />
        ))}
      </div>
    </section>
  )
}
