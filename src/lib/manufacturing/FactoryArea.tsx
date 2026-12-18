import { Portal } from '@src/lib/manufacturing/Portal'
import { signal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { useLayoutEffect, useRef, useState } from 'react'
import { useApp } from '@src/lib/boot'
import { getRelativePathIfContained } from '@src/lib/paths'
import type { ProjectAreaProps } from '@src/lib/workspaces/registry/contract'
import { factoryService } from '@src/lib/manufacturing/registry/contract'
import type {
  FactoryAccount,
  FactoryDraft,
} from '@src/lib/manufacturing/account'
import { MakePart } from '@src/lib/manufacturing/MakePart'
import { JobForm } from '@src/lib/manufacturing/JobForm'
import { PartPicker, type Binding } from '@src/lib/manufacturing/PartPicker'
import styles from './Factory.module.css'

function Request({
  account,
  binding,
  message,
}: {
  account?: FactoryAccount
  binding?: Binding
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
      <section className={styles.main}>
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
              {part?.entry} · Job {receipt.id}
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
              (projectRoot !== root || part.entry !== binding.activePath) && (
                <div role="status" className="rounded-md bg-primary/10 p-3">
                  This job still uses <strong>{part.entry}</strong>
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
                  draft.value = {
                    part,
                    projectRoot,
                    fields: draft.peek().fields,
                  }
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
                <span>{part.entry}</span>
                <button className={styles.secondary} onClick={reset}>
                  Change part
                </button>
                <Portal />
              </div>
            )}
          </>
        )}
      </section>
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
  return 'account' in state ? (
    <Request key={state.generation} binding={binding} account={state.account} />
  ) : (
    <Request binding={binding} message={state.message} />
  )
}

function projectBinding({ opening, active }: ProjectAreaProps) {
  const root = opening.project.value.contents.path
  const src = active?.editor.src.value
  const activePath = src
    ? getRelativePathIfContained(root, src)?.replaceAll('\\', '/')
    : undefined
  return { opening, activePath }
}

export function ProjectFactoryArea(props: ProjectAreaProps) {
  useSignals()
  return <FactoryArea binding={projectBinding(props)} />
}

export function GlobalMakePartArea() {
  return <MakePart />
}

export function ProjectMakePartArea(props: ProjectAreaProps) {
  useSignals()
  const binding = projectBinding(props)
  return (
    <MakePart
      key={JSON.stringify([
        props.opening.project.value.contents.path,
        binding.activePath,
      ])}
      binding={binding}
    />
  )
}
