import {
  discardQuestion,
  DiscardActions,
} from '@src/lib/manufacturing/DiscardActions'
import { ActionButton } from '@src/components/ActionButton'
import {
  sameProject,
  selectionError,
  stepExtension,
} from '@src/lib/manufacturing/part'
import {
  Portal,
  StepUploadHelp,
  UploadPortal,
} from '@src/lib/manufacturing/Portal'
import { signal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { useLayoutEffect, useRef, useState } from 'react'
import {
  newWorkspaceTabHistory,
  projectWorkspaceHref,
} from '@src/lib/workspaces/tabs'
import { useApp } from '@src/lib/boot'
import { getRelativePathIfContained } from '@src/lib/paths'
import type { ProjectAreaProps } from '@src/lib/workspaces/registry/contract'
import { factoryService } from '@src/lib/manufacturing/registry/contract'
import type {
  FactoryAccount,
  FactoryDraft,
} from '@src/lib/manufacturing/account'
import { JobForm } from '@src/lib/manufacturing/JobForm'
import { PartPicker, type Binding } from '@src/lib/manufacturing/PartPicker'
import styles from './Factory.module.css'

function Request({
  account,
  binding: source,
  message,
}: {
  account?: FactoryAccount
  binding?: Binding
  message?: string
}) {
  useSignals()
  const [local] = useState(() => signal<FactoryDraft>({}))
  const draft = account?.draft ?? local
  const state = draft.value
  const binding =
    state.opening && state.opening !== source?.opening
      ? { opening: state.opening, pinned: true, activePath: undefined }
      : source
  const { parts = [], projectRoot, order, receipt, picking } = state
  const pending = account?.pending.value
  const part = parts[0]
  const validation = state.jobId ? 'revision' : 'draft'
  const invalidDraft =
    (state.candidate && selectionError([state.candidate], validation)) ||
    (parts.length > 0 && selectionError(parts, validation)) ||
    (order &&
      (!part ||
        order.jobId !== state.jobId ||
        selectionError(
          order.lines?.map((line) => line.part) ?? [],
          validation
        ) ||
        order.lines.length !== parts.length ||
        order.lines.some((line, index) => line.part !== parts[index])))
  const choosing =
    (!account || !!state.jobId) && (!part || picking !== undefined)
  const [problem, setProblem] = useState('')
  const [canceling, setCanceling] = useState<FactoryDraft>()
  const root = binding?.opening.project.value.contents.path
  const reset = () => {
    if (account?.pending.peek() || draft.peek() !== state) return
    setCanceling(undefined)
    setProblem('')
    draft.value = {}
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
                draft.value = {
                  ...state,
                  copyUncertain: false,
                  order: undefined,
                }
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
                    'manufacture-project'
                  )}
                  state={newWorkspaceTabHistory}
                  variant="secondary"
                >
                  Open cloud project
                </ActionButton>
              )}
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
        ) : invalidDraft ? (
          <div className={styles.stack} role="alert">
            <span>
              This submission can’t be sent from ZDS. Add standalone KCL models
              to a project and choose them from Project Files. For STEP or STP
              files, use the <UploadPortal />.
            </span>
            <ActionButton
              Element="button"
              type="button"
              variant="secondary"
              disabled={pending}
              onClick={reset}
            >
              Discard submission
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
            {state.jobId && (
              <div className={styles.stack}>
                <p className="m-0 text-xs text-2">
                  Saving your project doesn’t update the job. A revision starts
                  with the versions you last submitted. Use Change part for each
                  model you want to update, then submit the revision.
                </p>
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
              ((projectRoot ?? part.project.root) !== root ||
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
                  select={(selected, projectRoot) => {
                    if (
                      draft.peek() !== state ||
                      account?.pending.peek() ||
                      account?.lifetime.aborted
                    )
                      return
                    if (
                      state.jobId &&
                      (!selected.project?.id ||
                        selected.project.id !== part?.project?.id)
                    ) {
                      setProblem(
                        'Choose a saved KCL model from the submitted project.'
                      )
                      return
                    }
                    const next = parts.slice()
                    const index = picking ?? 0
                    const before = next[index]
                    const changed =
                      before &&
                      (before.entry !== selected.entry ||
                        before.project.version !== selected.project.version)
                    if (
                      before?.drawings?.length &&
                      sameProject(before.project, selected.project)
                    ) {
                      selected.drawings = before.drawings.map((d) => ({
                        ...d,
                        pending: changed || d.pending,
                      }))
                    }
                    next.splice(index, 1, selected)
                    const issue = selectionError(
                      next,
                      state.jobId ? 'revision' : 'submission'
                    )
                    if (issue) {
                      setProblem(issue)
                      return
                    }
                    setProblem('')
                    const fields = { ...state.fields }
                    if (before && before.entry !== selected.entry) {
                      for (const key of [
                        'material',
                        'finish',
                        'quantity',
                        'notes',
                      ]) {
                        const prior = fields[before.entry + ':' + key]
                        if (prior !== undefined)
                          fields[selected.entry + ':' + key] = prior
                        delete fields[before.entry + ':' + key]
                      }
                    }
                    draft.value = {
                      ...state,
                      fields,
                      opening: binding?.opening,
                      parts: next,
                      projectRoot: projectRoot ?? state.projectRoot,
                      picking: undefined,
                    }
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
                        draft.value = { ...state, picking: undefined }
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
                  draft.value = { ...state, picking: index }
                }}
                order={order}
                review={(order) => {
                  draft.value = {
                    ...draft.peek(),
                    order,
                    projectRoot:
                      order?.lines[0]?.part.project?.root ??
                      draft.peek().projectRoot,
                    parts:
                      order?.lines.map((l) => l.part) ?? draft.peek().parts,
                  }
                }}
                finish={(receipt) => {
                  draft.value = {
                    parts: draft.peek().parts,
                    receipt,
                    jobId: state.jobId,
                  }
                }}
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
        <Request key="signed-out" binding={binding} message={state.message} />
      )}
    </div>
  )
}

function projectBinding({ opening, active, pinned }: ProjectAreaProps) {
  const root = opening.project.value.contents.path
  const src = active?.editor.src.value
  const activePath = src
    ? getRelativePathIfContained(root, src)?.replaceAll('\\', '/')
    : undefined
  return { opening, activePath, pinned }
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
  return <FactoryArea binding={projectBinding(props)} />
}
