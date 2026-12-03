import { Disclosure, Popover } from '@headlessui/react'
import { CustomIcon } from '@src/components/CustomIcon'
import { type ReactNode, useId } from 'react'

const jobStates = {
  queued: { group: 'In progress', label: 'Queued', dot: 'bg-chalkboard-50' },
  running: { group: 'In progress', label: 'Running', dot: 'bg-river-60' },
  'needs-attention': {
    group: 'Needs attention',
    label: 'Needs attention',
    dot: 'bg-warn-50',
  },
  completed: { group: 'Finished', label: 'Completed', dot: 'bg-succeed-50' },
  failed: { group: 'Finished', label: 'Failed', dot: 'bg-destroy-50' },
} as const

/** A job source supplies a source-qualified ID and owns its detail actions. */
export interface TrackedJob {
  id: string
  title: string
  kind: string
  status: keyof typeof jobStates
  statusLabel?: string
  details?: ReactNode
}

type JobGroup = (typeof jobStates)[TrackedJob['status']]['group']

export function JobTracker({
  jobs,
  className = '',
}: {
  jobs: readonly TrackedJob[]
  className?: string
}) {
  if (!jobs.length) {
    return null
  }
  const groups: Record<JobGroup, TrackedJob[]> = {
    'In progress': [],
    'Needs attention': [],
    Finished: [],
  }
  for (const job of jobs) {
    groups[jobStates[job.status].group].push(job)
  }
  const active = groups['In progress'].length
  const toReview = groups['Needs attention'].length
  const count =
    !active && toReview ? `${toReview} to review` : `${active} active`

  return (
    <Popover className="flex items-stretch border-r border-chalkboard-30 dark:border-chalkboard-80 lg:relative">
      <Popover.Button
        className={`${className} gap-1.5 whitespace-nowrap ui-open:bg-chalkboard-30 dark:ui-open:bg-chalkboard-80`}
        aria-haspopup="dialog"
      >
        <span>Jobs in progress</span>
        <span className="rounded-sm bg-chalkboard-30 px-1 tabular-nums dark:bg-chalkboard-80">
          {count}
        </span>
      </Popover.Button>
      <Popover.Panel
        as="dialog"
        open
        focus
        aria-label="Jobs in progress"
        className="absolute bottom-full left-auto right-1 z-10 m-0 mb-1 flex max-h-[60vh] w-96 max-w-[calc(100vw-0.5rem)] flex-col rounded border border-solid border-chalkboard-30 bg-chalkboard-10 p-0 text-sm text-inherit shadow-lg dark:border-chalkboard-70 dark:bg-chalkboard-90 lg:right-0"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-chalkboard-30 px-3 py-2 dark:border-chalkboard-80">
          <h2 className="m-0 text-sm font-semibold">Jobs in progress</h2>
          <Popover.Button
            aria-label="Hide jobs"
            title="Hide jobs"
            className="m-0 flex items-center rounded border-none p-1 hover:bg-chalkboard-20 dark:hover:bg-chalkboard-80"
          >
            <CustomIcon name="close" className="h-4 w-4" />
          </Popover.Button>
        </div>
        <section
          aria-label="Job list"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard users can scroll even when no job has an action.
          tabIndex={0} // eslint-disable-line jsx-a11y/no-noninteractive-tabindex -- The job list is keyboard-scrollable.
          className="min-h-0 overflow-y-auto overscroll-contain text-left focus-visible:outline-primary"
        >
          {Object.entries(groups).map(
            ([name, items]) =>
              items.length > 0 && (
                <div key={name}>
                  <h3 className="m-0 bg-chalkboard-20 px-3 py-1 text-xs font-medium dark:bg-chalkboard-100">
                    {name}
                  </h3>
                  <ul
                    aria-label={name}
                    className="m-0 list-none divide-y divide-chalkboard-20 p-0 dark:divide-chalkboard-80"
                  >
                    {items.map((job) => (
                      <JobRow key={job.id} job={job} />
                    ))}
                  </ul>
                </div>
              )
          )}
        </section>
      </Popover.Panel>
    </Popover>
  )
}

function JobRow({ job }: { job: TrackedJob }) {
  const titleId = useId()
  const stateId = useId()
  const state = jobStates[job.status]
  const summary = (
    <span className="block min-w-0 flex-1 text-left">
      <span
        id={titleId}
        className="block truncate text-sm font-medium"
        title={job.title}
      >
        {job.title}
      </span>
      <span
        id={stateId}
        className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-chalkboard-70 dark:text-chalkboard-40"
      >
        <span>{job.kind}</span>
        <span
          aria-hidden="true"
          className={`h-1.5 w-1.5 shrink-0 rounded-full ${state.dot}`}
        />
        <span>{job.statusLabel ?? state.label}</span>
      </span>
    </span>
  )
  if (!job.details) {
    return <li className="px-3 py-2">{summary}</li>
  }
  return (
    <Disclosure as="li">
      <Disclosure.Button
        aria-labelledby={titleId}
        aria-describedby={stateId}
        className="group m-0 flex w-full items-center gap-2 rounded-none border-none bg-transparent px-3 py-2 hover:bg-chalkboard-20 focus-visible:outline-primary dark:hover:bg-chalkboard-80"
      >
        {summary}
        <span aria-hidden="true">
          <CustomIcon
            name="caretDown"
            className="h-4 w-4 -rotate-90 group-aria-expanded:rotate-0"
          />
        </span>
      </Disclosure.Button>
      <Disclosure.Panel className="space-y-2 px-3 pb-3 text-sm">
        {job.details}
      </Disclosure.Panel>
    </Disclosure>
  )
}
