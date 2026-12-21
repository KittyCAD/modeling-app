import { signal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { ActionButton } from '@src/components/ActionButton'
import { useApp } from '@src/lib/boot'
import type {
  FactoryAccount,
  FactoryDraft,
} from '@src/lib/manufacturing/account'
import {
  DiscardActions,
  discardQuestion,
} from '@src/lib/manufacturing/DiscardActions'
import { partsOf, draftActions } from '@src/lib/manufacturing/draft'
import { JobForm } from '@src/lib/manufacturing/JobForm'
import { type Binding, PartPicker } from '@src/lib/manufacturing/PartPicker'
import { Portal, StepUploadHelp } from '@src/lib/manufacturing/Portal'
import { stepExtension } from '@src/lib/manufacturing/part'
import { factoryService } from '@src/lib/manufacturing/registry/contract'
import { getRelativePathIfContained } from '@src/lib/paths'
import {
  workspaceTabsService,
  type AreaActions,
  type ProjectAreaProps,
} from '@src/lib/workspaces/registry/contract'
import {
  newWorkspaceTabHistory,
  projectWorkspaceHref,
  workspaceTabId,
} from '@src/lib/workspaces/tabs'
import { routerService } from '@src/registry/contracts/router'
import { useLayoutEffect, useRef, useState } from 'react'
import styles from './Factory.module.css'

function Request({
  account,
  binding: source,
  closeArea,
  message,
}: {
  closeArea?: () => void
  account?: FactoryAccount
  binding?: Binding
  message?: string
}) {
  useSignals()
  const { registry } = useApp()
  const [openingJob, setOpeningJob] = useState(false)
  const [preview] = useState(() => {
    const draft = signal<FactoryDraft>({})
    return { draft, ...draftActions(draft, () => true) }
  })
  const actions = account ?? preview
  const { draft } = actions
  const state = draft.value
  const binding =
    state.opening && state.opening !== source?.opening
      ? { opening: state.opening, activePath: undefined }
      : source
  const parts = partsOf(state)
  const { order, receipt, picking } = state
  const pending = account?.pending.value
  const part = parts[0]
  const projectRoot =
    state.opening?.project.value.contents.path ?? part?.project.root
  const choosing =
    (!account || !!state.jobId) && (!part || picking !== undefined)
  const [problem, setProblem] = useState('')
  const [canceling, setCanceling] = useState<FactoryDraft>()
  const root = binding?.opening.project.value.contents.path
  const reset = () => {
    if (account?.pending.peek() || draft.peek() !== state) return
    setCanceling(undefined)
    setProblem('')
    actions.discard(state)
  }
  async function anotherJob() {
    if (!account?.canReplace(state) || openingJob) return
    const id = part?.project.id
    if (id && source?.opening.project.peek().storage?.projectId !== id) {
      // The receipt may be visible in a different tab or still on the local original.
      const href = projectWorkspaceHref(
        { scope: 'project', project: { kind: 'cloud', id }, projectOnly: true },
        'manufacture'
      )
      setProblem('')
      setOpeningJob(true)
      try {
        const tabs = registry.required(workspaceTabsService)
        await registry.required(routerService).navigate(href, {
          state: {
            workspaceTabId: workspaceTabId(
              newWorkspaceTabHistory,
              crypto.randomUUID()
            ),
            revealArea: tabs.requestArea(href, 'factory.part'),
          },
        })
      } catch {
        if (draft.peek() === state)
          setProblem('Could not open the cloud project. Try again.')
        return
      } finally {
        setOpeningJob(false)
      }
    }
    reset()
  }
  const body = useRef<HTMLDivElement>(null)
  const inDetails = state.jobId ? !choosing : state.shipping
  const step = order ? 2 : inDetails ? 1 : 0
  const labels = state.jobId
    ? [parts.length > 1 ? 'Parts' : 'Part', 'Details', 'Review']
    : ['Parts', 'Shipping', 'Review']
  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = 0
  }, [step, receipt])
  return (
    <div className={styles.scroll} ref={body}>
      <section className={styles.main}>
        {state.copyUncertain ? (
          <div className={styles.stack} role="alert">
            <h2 className={styles.title}>Check your Zoo Cloud library</h2>
            <p className="m-0">
              We couldn’t confirm the copy. Check your library before trying
              again. No job was submitted.
            </p>
            <ActionButton
              Element="button"
              type="button"
              variant="secondary"
              onClick={() => {
                account?.confirmCopyMissing(state)
              }}
            >
              I checked and no copy appeared
            </ActionButton>
            <ActionButton
              Element="button"
              type="button"
              variant="secondary"
              onClick={reset}
            >
              I found the copy. Discard submission
            </ActionButton>
          </div>
        ) : account?.uncertain.value ? (
          <div
            role="alert"
            className={`${styles.stack} ${styles.submissionWarning}`}
          >
            <h2 className={styles.title}>
              Check Zoo Manufacturing before submitting again
            </h2>
            <span>
              The request may have succeeded. Check your recent jobs to avoid a
              duplicate.
            </span>
            <Portal variant="secondary" />
            <ActionButton
              Element="button"
              type="button"
              variant="secondary"
              onClick={() => {
                account.uncertain.value = false
                if (!draft.peek().order) reset()
              }}
            >
              I checked and no submission appeared
            </ActionButton>
          </div>
        ) : receipt ? (
          <section role="status" className={styles.stack}>
            <h2 className={styles.title}>
              {state.jobId ? 'Job revised' : 'Quote requested'}
            </h2>
            <span>
              {parts.map((p) => p.entry).join(', ')} · Job {receipt.id}
            </span>
            {part?.project?.destinationLibrary && (
              <p className="m-0 text-sm">
                <strong>{part.source}</strong> is in{' '}
                {part.project.destinationLibrary}. Use the cloud project for
                future revisions.
              </p>
            )}
            {part?.project?.id && (
              <span className={styles.status}>
                Project {part.project.id} ·{' '}
                {parts
                  .map((p) => p.entry + ' ' + p.project?.version)
                  .join(', ')}
              </span>
            )}
            <div className={styles.actions}>
              {part?.project?.id && part.project.destinationLibrary && (
                <ActionButton
                  Element="link"
                  to={projectWorkspaceHref(
                    {
                      scope: 'project',
                      project: { kind: 'cloud', id: part.project.id },
                    },
                    'manufacture'
                  )}
                  state={newWorkspaceTabHistory}
                  variant="secondary"
                >
                  Open cloud project
                </ActionButton>
              )}
              <Portal variant="secondary" job={receipt.id} />
              {!state.jobId && (
                <ActionButton
                  Element="button"
                  type="button"
                  variant="secondary"
                  disabled={openingJob}
                  onClick={() => void anotherJob()}
                >
                  Submit another job
                </ActionButton>
              )}
              <ActionButton
                Element="button"
                type="button"
                variant="primary"
                disabled={openingJob}
                onClick={() => {
                  if (draft.peek() !== state || account?.pending.peek()) return
                  reset()
                  closeArea?.()
                }}
              >
                {state.jobId ? 'Done' : 'Close'}
              </ActionButton>
            </div>
            {problem && <p role="alert">{problem}</p>}
          </section>
        ) : (
          <>
            <div className={styles.stack}>
              <h2 className={styles.title}>
                {state.jobId
                  ? 'Revise Zoo Manufacturing job'
                  : 'Request a Zoo Manufacturing quote'}
              </h2>
              <ol className={styles.steps} aria-label="Job progress">
                {labels.map((label, index) => (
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
            {state.jobId && (
              <div className={styles.stack}>
                <span className={styles.status}>Job {state.jobId}</span>
                <div
                  role="note"
                  className="min-w-0 rounded-md border border-primary bg-primary/15 p-3 text-sm text-default"
                >
                  <strong className="mb-1 block font-semibold">
                    Saving your project doesn’t update the job.
                  </strong>
                  A revision starts with the versions you last submitted. Use{' '}
                  <strong className="font-semibold">Change part</strong> for
                  each model you want to update, then submit the revision.
                </div>
                {canceling === state ? (
                  <div className={styles.partActions}>
                    <p role="status" className="m-0 w-full">
                      {discardQuestion}
                    </p>
                    <DiscardActions
                      disabled={pending}
                      keep={() => setCanceling(undefined)}
                      discard={reset}
                    />
                  </div>
                ) : (
                  <ActionButton
                    Element="button"
                    type="button"
                    variant="secondary"
                    disabled={pending}
                    onClick={() => setCanceling(state)}
                  >
                    Cancel revision
                  </ActionButton>
                )}
              </div>
            )}
            {message && (
              <div role="status" className="rounded-md bg-2 p-3">
                {message}
              </div>
            )}
            {state.jobId &&
              binding &&
              part &&
              (projectRoot !== root ||
                (binding.activePath &&
                  !parts.some((p) => p.entry === binding.activePath))) && (
                <div role="status" className="rounded-md bg-primary/10 p-3">
                  This job still uses{' '}
                  <strong>{parts.map((p) => p.entry).join(', ')}</strong>
                  {projectRoot && (
                    <>
                      {' '}
                      from <strong>{part.source}</strong>
                    </>
                  )}
                  . Browsing other files won’t change it.
                  {!choosing &&
                    binding.activePath &&
                    stepExtension.test(binding.activePath) && (
                      <StepUploadHelp />
                    )}
                </div>
              )}
            {choosing ? (
              <>
                <PartPicker
                  key={JSON.stringify([root, binding?.activePath, picking])}
                  binding={binding}
                  revision={!!state.jobId}
                  alreadyInJob={parts.some(
                    (item, index) =>
                      index !== picking &&
                      item.entry === binding?.activePath &&
                      item.project.id ===
                        binding.opening.project.value.storage?.projectId
                  )}
                  select={(selected) => {
                    if (draft.peek() !== state) return
                    const issue = actions.selectModel(
                      state,
                      selected,
                      binding?.opening
                    )
                    setProblem(issue?.message ?? '')
                  }}
                />
                {problem && <p role="alert">{problem}</p>}
                {part && (
                  <ActionButton
                    Element="button"
                    type="button"
                    variant="secondary"
                    disabled={pending}
                    onClick={() => {
                      setProblem('')
                      if (draft.peek() === state && !account?.pending.peek())
                        account?.pickModel(state)
                    }}
                  >
                    Cancel
                  </ActionButton>
                )}
              </>
            ) : account ? (
              <JobForm
                parts={parts}
                account={account}
                binding={binding}
                change={(index) => {
                  if (draft.peek() !== state || account.pending.peek()) return
                  setProblem('')
                  account.pickModel(state, index)
                }}
                order={order}
              />
            ) : (
              <div className={styles.stack}>
                <div className={styles.selectedPart}>
                  <h3 className={styles.caption}>Selected part</h3>
                  <span>{part.entry}</span>
                </div>
                <ActionButton
                  Element="button"
                  type="button"
                  variant="secondary"
                  onClick={reset}
                >
                  Change part
                </ActionButton>
                <Portal variant="secondary" />
              </div>
            )}
          </>
        )}
      </section>
    </div>
  )
}

export function GlobalFactoryArea({ closeArea }: AreaActions) {
  return <FactoryArea closeArea={closeArea} />
}

function FactoryArea({
  binding,
  closeArea,
}: AreaActions & { binding?: Binding }) {
  useSignals()
  const { registry } = useApp()
  const state = registry.required(factoryService).value
  return (
    <div className={styles.request} data-reading-surface>
      {'account' in state ? (
        <Request
          key={state.generation}
          closeArea={closeArea}
          binding={binding}
          account={state.account}
        />
      ) : (
        <Request key="signed-out" binding={binding} message={state.message} />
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
  if (props.opening.project.value.version)
    return (
      <div className={styles.area}>
        <p role="status" className="m-0 p-4">
          This saved version is read-only. Open the latest version of the
          project to request a quote or revise a job.
        </p>
      </div>
    )
  return (
    <FactoryArea closeArea={props.closeArea} binding={projectBinding(props)} />
  )
}
