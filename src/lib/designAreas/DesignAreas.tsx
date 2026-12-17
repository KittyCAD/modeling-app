import { useState } from 'react'
import { CustomIcon, type CustomIconName } from '@src/components/CustomIcon'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import styles from './DesignAreas.module.css'

const jobs = [
  {
    id: '1048',
    name: 'Slotted bracket',
    status: 'In review',
    icon: 'stopwatch',
  },
  { id: '1045', name: 'Fan housing', status: 'In production', icon: 'gear' },
  { id: '1039', name: 'Bearing mount', status: 'Shipped', icon: 'exportModel' },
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
}: {
  label: string
  icon: CustomIconName
}) {
  return (
    <button
      type="button"
      aria-disabled="true"
      title="Design preview only"
      className="m-0 flex items-center gap-2 px-3 py-2 text-left text-sm font-medium b-4 hover:bg-2"
    >
      <CustomIcon
        name={icon}
        aria-hidden="true"
        className="w-5 shrink-0 text-2"
      />
      {label}
    </button>
  )
}

export function Manufacturing() {
  const [empty, setEmpty] = useState(false)
  return (
    <>
      <AreaMenu>
        <button
          type="button"
          className={styles.toggle}
          onClick={() => setEmpty(!empty)}
        >
          {empty ? 'Show sample jobs' : 'Show empty state'}
        </button>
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
            <PreviewButton
              label="Go to the Manufacturing Portal"
              icon="arrowRight"
            />
          </div>
        ) : (
          <div className={`${styles.content} ${styles.compact}`}>
            <h2 className={`${styles.heading} text-sm font-semibold`}>
              Manufacturing jobs
            </h2>
            <ul>
              {jobs.map((job) => (
                <li
                  key={job.id}
                  className="flex flex-wrap items-center justify-between gap-2 border-b b-4/50 py-3"
                >
                  <div>
                    <p className="font-medium">{job.name}</p>
                    <span className="text-xs text-2">Job #{job.id}</span>
                  </div>
                  <span className="flex items-center gap-1 rounded-full bg-2 px-2 py-1 text-xs">
                    <CustomIcon
                      name={job.icon}
                      className="w-4"
                      aria-hidden="true"
                    />
                    {job.status}
                  </span>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-2">
              <PreviewButton label="Manufacturing Portal" icon="arrowRight" />
              <PreviewButton label="Submit a New Job" icon="plus" />
            </div>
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
          <PreviewButton key={label} label={label} icon={icon} />
        ))}
      </div>
    </section>
  )
}
