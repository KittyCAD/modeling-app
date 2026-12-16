import { signal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { useLayoutEffect, useRef, useState } from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import { useApp } from '@src/lib/boot'
import { openExternalBrowserIfDesktop } from '@src/lib/openWindow'
import { getRelativePathIfContained } from '@src/lib/paths'
import { withSiteBaseURL } from '@src/lib/withBaseURL'
import type { ProjectAreaProps } from '@src/lib/workspaces/registry/contract'
import { routerService } from '@src/registry/contracts/router'
import { factoryService } from '@src/lib/manufacturing/registry/contract'
import type {
  FactoryAccount,
  FactoryDraft,
} from '@src/lib/manufacturing/account'
import { JobForm } from '@src/lib/manufacturing/JobForm'
import { PartPicker, type Binding } from '@src/lib/manufacturing/PartPicker'
import styles from './Factory.module.css'

function Portal({ job }: { job?: string }) {
  const href = withSiteBaseURL(
    '/account/manufacturing' + (job ? '?job=' + encodeURIComponent(job) : '')
  )
  return (
    <a
      className={styles.secondary}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={openExternalBrowserIfDesktop(href)}
    >
      {job ? 'View job in Factory' : 'Factory Portal'}{' '}
      <CustomIcon
        name="arrowRight"
        className="h-4 w-4 -rotate-45"
        aria-hidden
      />
    </a>
  )
}

function History({ account, job }: { account: FactoryAccount; job?: string }) {
  useSignals()
  const recent = account.jobs.value
  const jobs = job
    ? recent.toSorted((a, b) => Number(b.id === job) - Number(a.id === job))
    : recent
  return (
    <aside aria-label="Recent jobs" className={styles.history}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="m-0 text-sm font-semibold">Recent jobs</h3>
        <button
          className={styles.secondary}
          type="button"
          aria-label="Refresh jobs"
          title="Refresh jobs"
          disabled={account.loading.value}
          onClick={() => void account.refresh()}
        >
          <CustomIcon name="refresh" className="h-4 w-4" aria-hidden />
        </button>
      </div>
      {account.loading.value ? (
        <span role="status">Loading jobs…</span>
      ) : account.failed.value ? (
        <span role="alert">Could not load jobs.</span>
      ) : (
        !jobs.length && (
          <span className="text-2">Your submitted jobs will appear here.</span>
        )
      )}
      <div className={styles.jobs}>
        {jobs.map((item) => (
          <div
            key={item.id}
            className={styles.job}
            aria-current={job === item.id}
          >
            <strong className="truncate">{item.title}</strong>
            <span className="text-2">{item.status}</span>
            <Portal job={item.id} />
          </div>
        ))}
      </div>
      {job && !jobs.some((item) => item.id === job) && <Portal job={job} />}
      <Portal />
    </aside>
  )
}

function Request({
  account,
  binding,
  job,
  message,
}: {
  account?: FactoryAccount
  binding?: Binding
  job?: string
  message?: string
}) {
  useSignals()
  const [local] = useState(() => signal<FactoryDraft>({}))
  const draft = account?.draft ?? local
  const { part, projectRoot, order, receipt } = draft.value
  const root = binding?.opening.project.value.contents.path
  const reset = () => {
    draft.value = {}
  }
  const body = useRef<HTMLDivElement>(null)
  const step = order ? 2 : part ? 1 : 0
  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = 0
  }, [step, receipt])
  return (
    <div className={styles.area} ref={body} data-reading-surface>
      <div className={styles.layout}>
        <section className={styles.main}>
          {job && !part && !binding && (
            <div className={styles.row}>
              <span className="flex-1">Job {job.slice(0, 8)}</span>
              <Portal job={job} />
            </div>
          )}
          {account?.uncertain.value ? (
            <div role="alert" className={styles.stack}>
              <h2 className={styles.title}>
                Check Factory before submitting again
              </h2>
              <span>
                The upload may have succeeded. Check your recent jobs to avoid a
                duplicate.
              </span>
              <Portal />
              <button
                className={styles.secondary}
                onClick={() => {
                  reset()
                  account.uncertain.value = false
                }}
              >
                I checked my jobs
              </button>
            </div>
          ) : receipt ? (
            <section role="status" className={styles.stack}>
              <h2 className={styles.title}>Quote requested</h2>
              <span>
                {part?.files[0].path} · Job {receipt.id}
              </span>
              <div className={styles.actions}>
                <Portal job={receipt.id} />
                <button className={styles.primary} onClick={reset}>
                  New job
                </button>
              </div>
            </section>
          ) : (
            <>
              <div className={styles.stack}>
                <h2 className={styles.title}>Request a Factory quote</h2>
                <ol className={styles.steps} aria-label="Job progress">
                  {['Part', 'Details', 'Review'].map((label, index) => (
                    <li
                      key={label}
                      aria-current={step === index ? 'step' : undefined}
                      data-complete={index < step}
                    >
                      <span>{index + 1}</span>
                      {label}
                    </li>
                  ))}
                </ol>
              </div>
              {message && (
                <div role="status" className="rounded-md bg-2 p-3">
                  {message}
                </div>
              )}
              {binding &&
                part &&
                (projectRoot !== root ||
                  part.files[0].path !== binding.activePath) && (
                  <div role="status" className="rounded-md bg-primary/10 p-3">
                    This job still uses <strong>{part.files[0].path}</strong>
                    {projectRoot && (
                      <>
                        {' '}
                        from <strong>{part.source}</strong>
                      </>
                    )}
                    . Browsing other files won’t change it.
                  </div>
                )}
              {!part ? (
                <PartPicker
                  key={JSON.stringify([root, binding?.activePath])}
                  binding={binding}
                  select={(part, projectRoot) => {
                    draft.value = { part, projectRoot }
                  }}
                />
              ) : account ? (
                <JobForm
                  part={part}
                  account={account}
                  change={reset}
                  order={order}
                  review={(order) => {
                    draft.value = { ...draft.peek(), order }
                  }}
                  finish={(receipt) => {
                    draft.value = { part, receipt }
                  }}
                />
              ) : (
                <div className={styles.stack}>
                  <span>{part.files[0].path}</span>
                  <button className={styles.secondary} onClick={reset}>
                    Change part
                  </button>
                  <Portal />
                </div>
              )}
            </>
          )}
        </section>
        {account && !binding && <History account={account} job={job} />}
      </div>
    </div>
  )
}

export function GlobalFactoryArea() {
  return <FactoryArea />
}

function FactoryArea({ binding }: { binding?: Binding }) {
  useSignals()
  const { registry } = useApp()
  const state = registry.required(factoryService).value
  const search = registry.required(routerService).location.value.search
  const job = new URLSearchParams(search).get('job') ?? undefined
  return 'account' in state ? (
    <Request
      key={state.generation}
      binding={binding}
      account={state.account}
      job={job}
    />
  ) : (
    <Request binding={binding} message={state.message} />
  )
}

export function ProjectFactoryArea({ opening, active }: ProjectAreaProps) {
  useSignals()
  const root = opening.project.value.contents.path
  const src = active?.editor.src.value
  const activePath = src
    ? getRelativePathIfContained(root, src)?.replaceAll('\\', '/')
    : undefined
  return <FactoryArea binding={{ opening, activePath }} />
}
