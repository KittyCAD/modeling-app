import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import { DeleteConfirmationDialog } from '@src/components/DeleteProjectDialog'
import type {
  FactoryAccount,
  FactoryDraft,
} from '@src/lib/manufacturing/account'
import { revisionFor } from '@src/lib/manufacturing/draft'
import { useEffect, useRef, useState } from 'react'
import styles from './Factory.module.css'

export function RevisionConflict({
  account,
  draft,
  onEdit,
}: {
  account: FactoryAccount
  draft: FactoryDraft
  onEdit: () => void
}) {
  const alert = useRef<HTMLDivElement>(null)
  const [choice, setChoice] = useState<{
    draft: FactoryDraft
    step: 'confirm' | 'opening' | 'failed'
  }>()
  const step = choice?.draft === draft ? choice.step : undefined

  useEffect(() => {
    if (step === 'failed') {
      // Let the dialog restore focus to its trigger before announcing the failure.
      const frame = requestAnimationFrame(() => alert.current?.focus())
      return () => cancelAnimationFrame(frame)
    }
    if (!step) {
      alert.current?.focus()
    }
  }, [step])

  useEffect(() => {
    if (step !== 'opening' || !draft.jobId) {
      return
    }
    const controller = new AbortController()
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(15000),
    ])
    // Never discard first: the job may no longer be available or editable.
    void account
      .detail(draft.jobId, signal)
      .then((detail) => {
        if (controller.signal.aborted) {
          return
        }
        const latest = revisionFor(detail)
        if (
          latest &&
          latest.jobId === draft.jobId &&
          latest.jobVersionId !== draft.jobVersionId &&
          latest.parts[0].project.id ===
            draft.submittedParts?.[0]?.project.id &&
          account.canReplace(draft)
        ) {
          account.startRevision(draft, latest)
          return
        }
        setChoice({ draft, step: 'failed' })
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setChoice({ draft, step: 'failed' })
        }
      })
    return () => controller.abort()
  }, [account, draft, step])

  return (
    <div
      ref={alert}
      role="alert"
      tabIndex={-1}
      className={`${styles.submissionWarning} grid gap-2 border border-warn-70 dark:border-warn-80`}
    >
      <strong className="flex items-center gap-1.5 text-warn-70 dark:text-warn-20">
        <CustomIcon
          name="triangleExclamation"
          className="size-4 shrink-0"
          aria-hidden
        />
        Someone else has updated this job.
      </strong>
      <p className="m-0">
        Your revision wasn’t submitted. Copy any edits you want to keep, then
        reapply them to the latest revision.
      </p>
      {step === 'failed' && (
        <strong>
          Couldn’t open the latest revision. Your draft is still here.
        </strong>
      )}
      <div className={styles.actions}>
        {draft.order && (
          <ActionButton
            Element="button"
            type="button"
            variant="secondary"
            onClick={onEdit}
          >
            Keep editing
          </ActionButton>
        )}
        <ActionButton
          Element="button"
          type="button"
          variant="primary"
          onClick={() => setChoice({ draft, step: 'confirm' })}
        >
          Discard and open latest revision
        </ActionButton>
      </div>
      {(step === 'confirm' || step === 'opening') && (
        <DeleteConfirmationDialog
          title="Discard this revision and open the latest?"
          dismissButtonText="Go back"
          confirmButtonText={
            step === 'opening' ? 'Opening…' : 'Discard revision'
          }
          confirmDisabled={step === 'opening'}
          onDismiss={() => setChoice(undefined)}
          onConfirm={() => setChoice({ draft, step: 'opening' })}
        >
          Opening the latest revision will discard your draft changes. The
          submitted job won’t change.
        </DeleteConfirmationDialog>
      )}
    </div>
  )
}
