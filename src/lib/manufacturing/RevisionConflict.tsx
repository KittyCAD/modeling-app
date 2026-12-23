import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import { DeleteConfirmationDialog } from '@src/components/DeleteProjectDialog'
import { useApp } from '@src/lib/boot'
import type {
  FactoryAccount,
  FactoryDraft,
} from '@src/lib/manufacturing/account'
import {
  type DraftPart,
  type JobRevision,
  revisionFor,
  revisionInputs,
  sameRevisionParts,
  specKeys,
} from '@src/lib/manufacturing/draft'
import { reapplyParts } from '@src/lib/manufacturing/reapply'
import { factoryService } from '@src/lib/manufacturing/registry/contract'
import { Fragment, type ReactNode, useEffect, useRef, useState } from 'react'
import styles from './Factory.module.css'

const columns = ['Original', 'Latest submission', 'Your draft']

function differences(entry: string, parts: (DraftPart | undefined)[]) {
  const fields = parts.map((part) => part && revisionInputs(part))
  const pdfs = new Set(
    parts.flatMap((part) => part?.drawings?.map((pdf) => pdf.path) ?? [])
  )
  const rows = [
    { label: 'Model', values: fields.map((part) => part?.version), file: true },
    ...Array.from(pdfs, (path) => ({
      label: 'PDF: ' + path,
      values: parts.map(
        (part) =>
          part?.drawings
            ?.filter((pdf) => pdf.path === path)
            .map((pdf) => pdf.version)
            .sort()
            .join(',') || undefined
      ),
      file: true,
    })),
    ...specKeys.map((key) => ({
      label: key[0].toUpperCase() + key.slice(1),
      values: fields.map((part) => part?.[key]),
      file: false,
    })),
  ].filter(({ values }) => values.some((value) => value !== values[0]))
  if (!rows.length) return null
  return (
    <section
      key={entry}
      aria-label={entry}
      className="grid min-w-0 gap-2 rounded-lg bg-2 p-3"
    >
      <strong>{entry}</strong>
      {rows.map(({ label, values, file }) => {
        const [base, saved, mine] = values
        const overlap =
          !file &&
          parts.every(Boolean) &&
          base !== saved &&
          base !== mine &&
          saved !== mine
        return (
          <div key={label} className="grid min-w-0 gap-1 border-t b-4 pt-2">
            <strong>{label}</strong>
            <dl className={styles.review}>
              {values.map((value, index) => (
                <Fragment key={columns[index]}>
                  <dt>{columns[index]}</dt>
                  <dd
                    className={
                      index && value !== base ? 'font-semibold' : undefined
                    }
                  >
                    {file
                      ? fileLabel(value, values)
                      : value === undefined
                        ? '—'
                        : value || 'None'}
                  </dd>
                </Fragment>
              ))}
            </dl>
            {overlap && (
              <strong className="text-warn-80 dark:text-warn-20">
                Your draft would replace the latest value.
              </strong>
            )}
          </div>
        )
      })}
    </section>
  )
}

function fileLabel(
  value: string | number | undefined,
  [base, saved]: (string | number | undefined)[]
) {
  if (!value) return 'Not included'
  const label =
    value === base ? 'Original' : value === saved ? 'Latest' : 'Draft'
  const count = String(value).split(',').length
  return count > 1 ? `${label}: ${count} versions` : `${label} version`
}

export function RevisionConflict({
  account,
  draft,
  pending,
  onDiscard,
  onReapply,
  options,
  error,
}: {
  account: FactoryAccount
  draft: FactoryDraft
  pending: boolean
  error: string | Error | undefined
  onDiscard: () => void
  options: ReactNode
  onReapply?: (revision: JobRevision) => void
}) {
  const { registry } = useApp()
  const alert = useRef<HTMLDivElement>(null)
  const [latest, setLatest] = useState<JobRevision | null>()
  const [attempt, retry] = useState(0)
  const [confirming, setConfirming] = useState(false)
  const original = draft.submittedParts ?? []
  const mine = draft.order?.parts ?? []

  useEffect(() => {
    alert.current?.focus()
    if (!draft.jobId) return
    const controller = new AbortController()
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(15000),
    ])
    void account
      .detail(draft.jobId, signal)
      .then((detail) => {
        if (controller.signal.aborted) return
        const saved = revisionFor(detail)
        setLatest(
          saved &&
            saved.jobId === draft.jobId &&
            saved.jobVersionId !== draft.jobVersionId &&
            saved.parts[0].project.id === draft.submittedParts?.[0]?.project.id
            ? saved
            : null
        )
      })
      .catch(() => {
        if (!controller.signal.aborted) setLatest(null)
      })
    return () => controller.abort()
  }, [account, draft, attempt])

  const parts = latest && reapplyParts(original, latest.parts, mine)
  const submitted = latest && parts && sameRevisionParts(latest.parts, parts)
  const snapshots = [original, latest?.parts ?? [], mine]
  const entries = new Set(
    snapshots.flatMap((snapshot) => snapshot.map((part) => part.entry))
  )

  return (
    <div className={styles.stack}>
      <div
        role="alert"
        ref={alert}
        tabIndex={-1}
        className={`${styles.submissionWarning} grid gap-2 border border-warn-70 dark:border-warn-80`}
      >
        <strong className="flex items-center gap-1.5 text-warn-80 dark:text-warn-20">
          <CustomIcon
            name="triangleExclamation"
            className="size-4 shrink-0"
            aria-hidden
          />
          This job has been updated.
        </strong>
        {latest === undefined ? (
          'Checking the latest revision…'
        ) : latest === null ? (
          'Couldn’t load an editable revision. Your draft is still here.'
        ) : submitted ? (
          <span>These changes have already been submitted.</span>
        ) : !parts ? (
          'These changes can’t be combined safely. Review the differences before starting from the latest revision.'
        ) : (
          'Your draft wasn’t submitted. Apply your edits to the latest submission, then review the result.'
        )}
      </div>
      {latest &&
        !submitted &&
        Array.from(entries, (entry) =>
          differences(
            entry,
            snapshots.map((snapshot) =>
              snapshot.find((part) => part.entry === entry)
            )
          )
        )}
      {parts && !submitted && options}
      {parts && !submitted && error && (
        <div role="alert" tabIndex={-1} ref={(node) => node?.focus()}>
          {typeof error === 'string' ? error : error.message}
        </div>
      )}
      <div className={styles.actions}>
        {!submitted && (
          <ActionButton
            Element="button"
            type="button"
            variant="secondary"
            disabled={pending}
            onClick={onDiscard}
          >
            Discard my draft
          </ActionButton>
        )}
        {latest === null && (
          <ActionButton
            Element="button"
            type="button"
            variant="primary"
            onClick={() => {
              setLatest(undefined)
              retry(attempt + 1)
            }}
          >
            Retry
          </ActionButton>
        )}
        {latest &&
          (submitted ? (
            <ActionButton
              Element="button"
              type="button"
              variant="primary"
              onClick={() => {
                if (!account.canReplace(draft)) return
                const { view } = registry.required(factoryService).peek()
                account.discard(draft)
                view.showJob(latest.jobId)
              }}
            >
              View job details
            </ActionButton>
          ) : parts ? (
            <ActionButton
              Element="button"
              type="button"
              variant="primary"
              disabled={pending || !onReapply}
              onClick={() => onReapply?.({ ...latest, parts })}
            >
              {pending ? 'Preparing…' : 'Start new revision with my changes'}
            </ActionButton>
          ) : (
            <ActionButton
              Element="button"
              type="button"
              variant="primary"
              onClick={() => setConfirming(true)}
            >
              Discard and open latest revision
            </ActionButton>
          ))}
      </div>
      {confirming && latest && (
        <DeleteConfirmationDialog
          title="Discard this revision and open the latest?"
          dismissButtonText="Go back"
          confirmButtonText="Discard revision"
          onDismiss={() => setConfirming(false)}
          onConfirm={() => {
            if (account.canReplace(draft)) account.startRevision(draft, latest)
          }}
        >
          Opening the latest revision will discard your draft changes. The
          submitted job won’t change.
        </DeleteConfirmationDialog>
      )}
    </div>
  )
}
