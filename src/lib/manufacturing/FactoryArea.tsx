import { signal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { ActionButton } from '@src/components/ActionButton'
import { useApp } from '@src/lib/boot'
import type {
  FactoryAccount,
  FactoryDraft,
} from '@src/lib/manufacturing/account'
import { DeleteConfirmationDialog } from '@src/components/DeleteProjectDialog'
import { discardCopy } from '@src/lib/manufacturing/DiscardActions'
import { partsOf, draftActions } from '@src/lib/manufacturing/draft'
import { JobForm } from '@src/lib/manufacturing/JobForm'
import { type Binding, PartPicker } from '@src/lib/manufacturing/PartPicker'
import { Portal } from '@src/lib/manufacturing/Portal'
import { navigateManufacture } from '@src/lib/manufacturing/openWorkspace'
import { projectWorkspaceHref, newProjectTabId } from '@src/lib/workspaces/tabs'
import { useLayoutEffect, useRef, useState } from 'react'
import styles from './Factory.module.css'

export function Request({
  account,
  binding: source,
  onBack,
  message,
}: {
  onBack?: () => void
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
  const { order } = state
  const pending = account?.pending.value
  const part = parts[0]
  const needsLinkedProject =
    !!state.jobId &&
    !!part?.project.id &&
    binding?.opening.project.value.storage?.projectId !== part.project.id
  const [problem, setProblem] = useState('')
  const [canceling, setCanceling] = useState<FactoryDraft>()
  const confirmation = canceling === state ? discardCopy(state) : undefined
  const reset = () => {
    if (account?.pending.peek() || draft.peek() !== state) return
    setCanceling(undefined)
    setProblem('')
    actions.discard(state)
  }
  function close() {
    if (draft.peek() !== state || account?.pending.peek()) return
    reset()
    onBack?.()
  }
  async function openLinkedProject() {
    if (!account?.canReplace(state) || openingJob) return
    const id = part?.project.id
    if (id && source?.opening.project.peek().storage?.projectId !== id) {
      // The revision form may be in a different tab.
      const href = projectWorkspaceHref(
        { scope: 'project', project: { kind: 'cloud', id }, projectOnly: true },
        'manufacture'
      )
      setProblem('')
      setOpeningJob(true)
      await navigateManufacture(
        registry,
        { href, tabId: newProjectTabId(), show: 'form' },
        () => setProblem('Could not open the cloud project. Try again.')
      )
      setOpeningJob(false)
    }
  }
  const body = useRef<HTMLDivElement>(null)
  const labels = state.jobId
    ? ['Parts', 'Review']
    : ['Parts', 'Shipping', 'Review']
  const step = order ? labels.length - 1 : state.shipping ? 1 : 0
  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = 0
  }, [step])
  return (
    <div className={styles.scroll} ref={body}>
      {onBack && (
        <ActionButton
          Element="button"
          type="button"
          variant="ghost"
          onClick={onBack}
        >
          All jobs
        </ActionButton>
      )}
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
            <Portal kind="jobs" variant="secondary" />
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
            {(state.jobId || confirmation) && (
              <div className={styles.stack}>
                {state.jobId && (
                  <span className={styles.status}>Job {state.jobId}</span>
                )}
                {!order && needsLinkedProject && (
                  <ActionButton
                    Element="button"
                    type="button"
                    variant="primary"
                    disabled={openingJob || pending}
                    onClick={() => void openLinkedProject()}
                  >
                    Open linked project
                  </ActionButton>
                )}
                {confirmation && (
                  <DeleteConfirmationDialog
                    title={confirmation.title}
                    dismissButtonText="Go back"
                    confirmButtonText={confirmation.action}
                    confirmDisabled={pending}
                    onDismiss={() => setCanceling(undefined)}
                    onConfirm={close}
                  >
                    {confirmation.description}
                  </DeleteConfirmationDialog>
                )}
              </div>
            )}
            {message && (
              <div role="status" className="rounded-md bg-2 p-3">
                {message}
              </div>
            )}
            {problem && <p role="alert">{problem}</p>}
            {!account && !part ? (
              <PartPicker
                key={binding?.activePath}
                binding={binding}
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
            ) : account ? (
              <JobForm
                onDiscardRevision={() => setCanceling(state)}
                parts={parts}
                account={account}
                binding={needsLinkedProject ? undefined : binding}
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
                <Portal kind="jobs" variant="secondary" />
              </div>
            )}
          </>
        )}
      </section>
    </div>
  )
}
