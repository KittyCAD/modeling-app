import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import type { Part } from '@src/lib/manufacturing/part'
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

function PartFile({
  file,
  entry,
}: {
  file: Part['files'][number]
  entry?: string
}) {
  return (
    <div className={styles.file}>
      <CustomIcon name="model" className="size-5 shrink-0 text-2" aria-hidden />
      <span className="min-w-0 flex-1">
        {entry && entry !== file.path
          ? `${entry} (sent as ${file.path})`
          : file.path}
      </span>
      <span className={styles.fileSize}>
        {file.data.size.toLocaleString()} bytes
      </span>
    </div>
  )
}

function SelectedPart({
  part,
  change,
  pending,
}: {
  part: Part
  change?: () => void
  pending?: boolean
}) {
  const [model, ...imports] = part.files
  return (
    <section className={styles.stack}>
      <div className={styles.selectedPart}>
        <div className={styles.partHeader}>
          <h3 className={styles.caption}>Selected part</h3>
          <span className="flex items-center gap-1 text-xs text-2">
            <CustomIcon name="lockClosed" className="size-4" aria-hidden />
            Read-only
          </span>
        </div>
        {model && <PartFile file={model} entry={part.entry} />}
        <span className="text-xs text-2">
          {part.source} · Copy captured at{' '}
          {part.capturedAt.toLocaleTimeString()}
        </span>
      </div>
      {change && (
        <ActionButton
          Element="button"
          type="button"
          variant="secondary"
          className={styles.changePart}
          disabled={pending}
          onClick={change}
        >
          <CustomIcon name="arrowLeft" aria-hidden />
          <span className="text-balance">Change part in step 1</span>
        </ActionButton>
      )}
      {imports.length > 0 && (
        <div className={styles.selectedPart}>
          <h3 className={styles.caption}>Included files</h3>
          {imports.map((file) => (
            <PartFile key={file.path} file={file} />
          ))}
        </div>
      )}
    </section>
  )
}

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
  const changePart = () => {
    draft.value = { fields: draft.peek().fields }
  }
  const reset = () => {
    draft.value = {}
  }
  const body = useRef<HTMLDivElement>(null)
  const step = order ? 2 : part ? 1 : 0
  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = 0
  }, [step, receipt])
  return (
    <div className={styles.scroll} ref={body}>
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
            <Portal variant="secondary" />
            <ActionButton
              Element="button"
              type="button"
              variant="secondary"
              onClick={() => {
                reset()
                account.uncertain.value = false
              }}
            >
              I checked my jobs
            </ActionButton>
          </div>
        ) : receipt ? (
          <section role="status" className={styles.stack}>
            <h2 className={styles.title}>Quote requested</h2>
            <span>
              {part?.entry} · Job {receipt.id}
            </span>
            <div className={styles.actions}>
              <Portal variant="secondary" job={receipt.id} />
              <ActionButton
                Element="button"
                type="button"
                variant="primary"
                onClick={reset}
              >
                New job
              </ActionButton>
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
            {part && (
              <SelectedPart
                part={part}
                change={order ? undefined : changePart}
                pending={account?.pending.value}
              />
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
                order={order}
                review={(order) => {
                  draft.value = { ...draft.peek(), order }
                }}
                finish={(receipt) => {
                  draft.value = { part, receipt }
                }}
              />
            ) : (
              <Portal variant="secondary" />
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
  return (
    <div className={styles.request} data-reading-surface>
      {'account' in state ? (
        <Request
          key={state.generation}
          binding={binding}
          account={state.account}
        />
      ) : (
        <Request binding={binding} message={state.message} />
      )}
    </div>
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
