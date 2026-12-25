import { Dialog } from '@headlessui/react'
import { flushSync } from 'react-dom'
import { useSignals } from '@preact/signals-react/runtime'
import { ActionButton } from '@src/components/ActionButton'
import { Spinner } from '@src/components/Spinner'
import { CustomIcon } from '@src/components/CustomIcon'
import type {
  FactoryAccount,
  FactoryDraft,
} from '@src/lib/manufacturing/account'
import type { Catalog } from '@src/lib/manufacturing/api'
import {
  partsOf,
  pendingPartsOf,
  availablePDFs,
  canReturnToReview,
  configure,
  pendingDrawings,
  type DraftPart,
  type PendingPart,
  pendingEntry,
  pendingPartError,
  hasStaleDrawing,
  type PartSpecs,
  partSpecs,
  hasPartEdits,
} from '@src/lib/manufacturing/draft'
import {
  type Binding,
  type PickerFiles,
  ProjectFilesSelect,
  RevisionModelPicker,
  usePartPicker,
} from '@src/lib/manufacturing/PartPicker'
import { FileUploadHelp, ModelError } from '@src/lib/manufacturing/Portal'
import {
  type Drawing,
  EngineUnavailableError,
  MultipleSolidsError,
  sameProject,
  stepExtension,
} from '@src/lib/manufacturing/part'
import {
  duplicateModels,
  ModelWarnings,
} from '@src/lib/manufacturing/ModelWarnings'
import { Specifications } from '@src/lib/manufacturing/Specifications'
import { isErr, reportRejection } from '@src/lib/trap'
import type { FormEvent, ReactNode } from 'react'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import styles from './PartsStep.module.css'

const otherProject = "Parts from other projects aren't supported at this time."

interface RevisionControls {
  modelChange: (
    part: DraftPart
  ) => { keep: () => void; update: () => Promise<void> } | undefined
  renderDrawings: (
    part: DraftPart,
    update: (drawings: Drawing[] | undefined) => void
  ) => ReactNode
  footer: (checkPending: () => boolean) => ReactNode
}

function PartFields({
  part,
  catalog,
  revision,
  changeSpecs,
  changeDrawings,
}: {
  part: DraftPart
  catalog: Catalog
  revision?: RevisionControls
  changeSpecs: (next: PartSpecs) => void
  changeDrawings: (drawings: Drawing[] | undefined) => void
}) {
  const specs = partSpecs(part)
  const pdfs = availablePDFs(part)
  const staleDrawing = hasStaleDrawing(part)
  return (
    <>
      <div className={styles.specifications}>
        <Specifications
          catalog={catalog}
          fields={specs.fields}
          onChange={(fields) => changeSpecs({ ...specs, fields })}
        />
      </div>
      {revision?.renderDrawings(part, changeDrawings)}
      {!revision && staleDrawing && (
        <p className={styles.note}>
          Some PDFs are from an earlier version. Choose from the PDFs below, or
          save to remove the earlier PDFs.
        </p>
      )}
      {!revision && pdfs.length > 0 && (
        <details className={styles.drawings} key={part.entry}>
          <summary>
            Supporting PDFs (optional)
            {specs.pdfs.length ? ` · ${specs.pdfs.length} selected` : ''}
          </summary>
          <p className={styles.note}>
            Select PDFs from this project to include with this part.
          </p>
          {pdfs.map((path) => (
            <label className={styles.check} key={path}>
              <input
                type="checkbox"
                checked={specs.pdfs.includes(path)}
                onChange={(event) =>
                  changeSpecs({
                    ...specs,
                    pdfs: event.currentTarget.checked
                      ? [...specs.pdfs, path]
                      : specs.pdfs.filter((pdf) => pdf !== path),
                  })
                }
              />
              {path}
            </label>
          ))}
        </details>
      )}
    </>
  )
}

type Status =
  | 'Ready'
  | 'Incomplete'
  | 'Invalid model'
  | 'Analyzing…'
  | 'Complete'

function PartIcon({ status, warning }: { status: Status; warning?: string }) {
  if (status === 'Analyzing…')
    return <Spinner className="size-4 shrink-0" aria-hidden="true" />
  if (status === 'Incomplete' || status === 'Invalid model' || warning) {
    return (
      <CustomIcon
        name="triangleExclamation"
        className={
          status === 'Invalid model'
            ? 'size-4 shrink-0 text-destroy-70 dark:text-destroy-40'
            : 'size-4 shrink-0 text-warn-70 dark:text-warn-40'
        }
        role="img"
        aria-label={warning}
        aria-hidden={!warning}
      />
    )
  }
  return <CustomIcon name="model" className={styles.modelIcon} aria-hidden />
}

function PartStatus({ status }: { status: Status }) {
  if (status === 'Complete') return null
  return (
    <span role="status" className={styles.status} data-status={status}>
      {status}
    </span>
  )
}

function PendingCard({
  account,
  files,
  revision,
  card,
  duplicates,
  catalog,
  entries,
  disabled,
  foreignProject,
  onCancel,
  onDone,
}: {
  account: FactoryAccount
  files: PickerFiles
  revision?: RevisionControls
  card: PendingPart
  duplicates?: readonly string[]
  catalog: Catalog
  entries: string[]
  disabled: boolean
  foreignProject: boolean
  onCancel: () => void
  onDone: (entry: string) => void
}) {
  useSignals()
  const draft = account.draft.value
  const id = useId()
  const { chooseProjectPart, busy, error, clearError } = usePartPicker({
    files,
    revision: !!revision,
    cardId: card.id,
  })
  const [problem, setProblem] = useState<{
    card: PendingPart
    message: string
  }>()
  const issue = error || (problem?.card === card && problem.message)
  const entry = pendingEntry(card) ?? ''
  const unavailable = !!entry && !entries.includes(entry)
  const model = card.part
  const retryEntry =
    issue instanceof EngineUnavailableError
      ? issue.entry
      : card.issue && model?.modelWarning
        ? entry
        : undefined
  const showFields = !unavailable && !foreignProject && !busy
  const status: Status = busy
    ? 'Analyzing…'
    : card.issue instanceof MultipleSolidsError ||
        (card.issue && stepExtension.test(entry))
      ? 'Invalid model'
      : unavailable || pendingPartError(card, catalog)
        ? 'Incomplete'
        : 'Ready'

  function choose(path: string) {
    clearError()
    setProblem(undefined)
    if (path) {
      void chooseProjectPart(path).catch(reportRejection)
    } else {
      const failure = account.clearPendingSelection(draft, card.id)
      if (failure) setProblem({ card, message: failure.message })
    }
  }
  function done(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!model || unavailable || disabled || busy || !account.canReplace(draft))
      return
    const failure = account.commitPendingPart(draft, card.id, catalog)
    if (failure) setProblem({ card, message: failure.message })
    else onDone(model.entry)
  }
  return (
    <details open className={styles.newPart}>
      <summary className={styles.pendingHeader}>
        <PartIcon
          status={status}
          warning={
            model?.modelWarning && !card.issue
              ? stepExtension.test(entry)
                ? 'Unverified STEP model'
                : 'Unverified KCL model'
              : duplicates
                ? 'Possible duplicate part'
                : undefined
          }
        />
        <strong>{card.entry || 'New part'}</strong>
        <PartStatus status={status} />
        <CustomIcon name="caretDown" aria-hidden className="size-4 shrink-0" />
      </summary>
      <form
        aria-label={entry || 'New part'}
        className={styles.pendingForm}
        onSubmit={done}
      >
        <ProjectFilesSelect
          required={!(issue instanceof EngineUnavailableError)}
          entries={entries}
          value={unavailable ? '' : entry}
          aria-describedby={id}
          aria-invalid={!!issue && !(issue instanceof EngineUnavailableError)}
          disabled={disabled || busy || foreignProject || !entries.length}
          aria-busy={busy}
          onChange={(event) => choose(event.currentTarget.value)}
        />
        {issue ? (
          <ModelError
            issue={issue}
            id={id}
            className={styles.message}
            onRetry={
              retryEntry &&
              !busy &&
              !disabled &&
              !foreignProject &&
              entries.includes(retryEntry)
                ? () => choose(retryEntry)
                : undefined
            }
          />
        ) : foreignProject ? (
          <p id={id} role="alert" className={styles.message}>
            {otherProject}
          </p>
        ) : (
          <p id={id} className={styles.note}>
            {unavailable || !entries.length
              ? 'Choose an available model from the original project.'
              : 'Use a saved model with one solid body.'}
          </p>
        )}
        {model && showFields && !card.issue && (
          <ModelWarnings
            part={model}
            duplicates={duplicates}
            onRetry={!disabled ? () => choose(entry) : undefined}
          />
        )}
        {showFields && model && (
          <fieldset disabled={disabled} className={styles.fields}>
            <PartFields
              part={model}
              catalog={catalog}
              revision={revision}
              changeSpecs={(specs) =>
                account.changePendingSpecs(draft, card.id, specs)
              }
              changeDrawings={(drawings) =>
                account.changePendingDrawings(draft, card.id, drawings ?? [])
              }
            />
          </fieldset>
        )}
        <div className={styles.actions}>
          <ActionButton
            Element="button"
            type="button"
            variant="secondary"
            disabled={disabled}
            onClick={onCancel}
          >
            Cancel
          </ActionButton>
          <ActionButton
            Element="button"
            type="submit"
            variant="primary"
            disabled={
              disabled ||
              busy ||
              !!card.issue ||
              !model ||
              unavailable ||
              foreignProject
            }
          >
            Done
          </ActionButton>
        </div>
      </form>
    </details>
  )
}

export function PartsStep({
  account,
  binding,
  catalog,
  onNext,
  discard,
  revision,
}: {
  account: FactoryAccount
  binding?: Binding
  catalog: Catalog
  onNext: () => Error | undefined
  discard?: ReactNode
  revision?: RevisionControls
}) {
  useSignals()
  const draft = account.draft.value
  const parts = partsOf(draft)
  const returning = canReturnToReview(draft, catalog)
  const { editing: edit } = draft
  const cards = pendingPartsOf(draft)
  const first = parts[0] ?? cards.find((card) => card.part)?.part
  const [warning, setWarning] = useState<{
    draft: FactoryDraft
    message: string
  }>()
  const problem = warning?.draft === draft ? warning.message : ''
  function setProblem(message: string) {
    setWarning(message ? { draft: account.draft.peek(), message } : undefined)
  }
  const [feedback, setFeedback] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  const alert = useRef<HTMLParagraphElement>(null)
  const partList = useRef<HTMLUListElement>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  const editor = useRef<HTMLFieldSetElement>(null)
  const keepButton = useRef<HTMLButtonElement>(null)
  const [switchRequest, setSwitchRequest] = useState<{
    draft: FactoryDraft
    target: DraftPart
  }>()
  const switchTarget =
    switchRequest?.draft === draft ? switchRequest.target : undefined
  const focusEdit = useRef(false)
  const id = useId()
  const pending =
    account.pending.value || account.uncertain.value || !!draft.copyUncertain

  const { files, entries, project, busy } = usePartPicker({
    binding,
    revision: !!revision,
  })

  const canEdit = () => account.canReplace(draft)

  const foreignProject =
    !!first?.project &&
    !!project &&
    !sameProject(first.project, {
      root: project.contents.path,
      id: project.storage?.projectId,
    })
  const added = new Set(parts.map((part) => part.entry))
  if (edit) added.add(edit.model.entry)
  const availableModels = foreignProject
    ? []
    : entries.filter((entry) => !added.has(entry))
  const reserved = new Set(cards.map(pendingEntry))
  const canPick = cards.length < availableModels.length
  const part = edit?.model
  const dirty = hasPartEdits(draft)
  const rows = draft.parts ?? []
  const duplicates = duplicateModels(
    rows.flatMap((row) => {
      if ('id' in row) {
        return row.part?.entry ?? []
      }
      return row === edit?.part ? edit.model.entry : row.entry
    })
  )
  const incomplete = new Set(
    parts.filter(
      (part) =>
        (edit?.part === part && dirty) ||
        isErr(configure(part, catalog)) ||
        (revision ? pendingDrawings([part]) : hasStaleDrawing(part))
    )
  )
  const remaining = cards.length + incomplete.size
  const reading = cards.some((card) => card.reading)
  function startAdding() {
    if (!canEdit() || !canPick) return
    flushSync(() => {
      account.addPendingPart(draft, binding?.opening)
      setProblem('')
    })
    const forms = partList.current?.querySelectorAll('details > form')
    if (forms?.length) forms[forms.length - 1].querySelector('select')?.focus()
  }

  // Pending cards must be completed explicitly, even when every field is valid.
  function checkPending() {
    if (!cards.length) return true
    const index = cards.findIndex((card) => pendingPartError(card, catalog))
    const form =
      partList.current?.querySelectorAll('details > form')[Math.max(0, index)]
    if (form) {
      const card = form.closest('details')
      if (card) card.open = true
      const invalid = Array.from(
        form.querySelectorAll<
          HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
        >('input,textarea,select')
      ).find((field) => field.willValidate && !field.validity.valid)
      if (invalid) {
        invalid.focus()
        invalid.reportValidity()
      } else if (index < 0)
        form.querySelector<HTMLButtonElement>('button[type=submit]')?.focus()
      else form.querySelector('select')?.focus()
    }
    if (index < 0) setFeedback('Choose Done or Cancel before continuing.')
    return false
  }

  useLayoutEffect(() => {
    if (problem) alert.current?.focus()
  }, [problem])

  useLayoutEffect(() => {
    if (focusEdit.current) editor.current?.querySelector('select')?.focus()
    focusEdit.current = false
  }, [edit?.part, draft.picking])

  function editPart(part: DraftPart) {
    if (!canEdit()) return
    if (part === edit?.part) {
      heading.current?.focus()
      return
    }
    if (dirty) {
      setSwitchRequest({ draft, target: part })
      return
    }
    openEditor(part)
  }

  function openEditor(target: DraftPart) {
    focusEdit.current = true
    account.editPart(account.draft.peek(), target)
    setProblem('')
    setFeedback('')
  }

  function resolveSwitch(choice: 'keep' | 'discard' | 'save') {
    flushSync(() => setSwitchRequest(undefined))
    if (!switchTarget || !canEdit()) return
    if (choice === 'keep') {
      editor.current?.querySelector('select')?.focus()
      return
    }
    if (choice === 'save') {
      if (!editor.current?.form?.reportValidity() || !commitPart()) return
    }
    openEditor(switchTarget)
  }

  function removePart(part: DraftPart) {
    if (!canEdit() || !parts.includes(part)) return
    account.removePart(draft, part)
    setProblem('')
    setFeedback(`Removed ${part.entry}.`)
  }

  function changeSpecs(next: PartSpecs) {
    if (!canEdit() || !part) return
    account.changeSpecs(draft, next)
    setProblem('')
  }

  function savePart(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    commitPart()
  }

  function commitPart() {
    if (!part || !canEdit() || draft.picking !== undefined) return
    const issue = account.savePart(draft, catalog)
    if (isErr(issue)) {
      setProblem(issue.message)
      return
    }
    setProblem('')
    setFeedback(`Updated ${part.entry}.`)
    heading.current?.focus()
    return true
  }

  function next() {
    if (!canEdit() || !checkPending() || !parts.length) return
    if (dirty) {
      setProblem('Save or cancel your part changes before continuing.')
      return
    }
    const issue = onNext()
    if (issue) setProblem(issue.message)
  }

  const fields =
    revision && edit && draft.picking !== undefined ? (
      <div id={id + '-editor'}>
        <RevisionModelPicker
          files={files}
          model={edit.model}
          otherParts={parts.filter((item) => item !== edit.part)}
          select={(selected) => {
            const latest = account.draft.peek()
            if (latest.editing !== edit || latest.picking !== draft.picking)
              return
            focusEdit.current = true
            const issue = account.selectModel(
              latest,
              selected,
              binding?.opening
            )
            setProblem(issue?.message ?? '')
          }}
          onBack={() => {
            focusEdit.current = true
            account.pickModel(draft, false)
          }}
        />
      </div>
    ) : (
      part && (
        <fieldset
          ref={editor}
          id={id + '-editor'}
          disabled={pending || busy}
          className={styles.fields}
        >
          {revision && edit && binding && !foreignProject && (
            <ActionButton
              Element="button"
              type="button"
              variant="secondary"
              className="min-w-0 justify-self-start outline outline-1 -outline-offset-1 outline-color-4"
              onClick={() => {
                if (canEdit()) account.pickModel(draft, true)
              }}
            >
              Replace model
            </ActionButton>
          )}
          <PartFields
            part={part}
            catalog={catalog}
            revision={revision}
            changeSpecs={changeSpecs}
            changeDrawings={(drawings) => {
              if (canEdit()) account.revisePart(draft, part, { drawings })
            }}
          />
          {edit && (
            <div className={styles.actions}>
              <ActionButton Element="button" type="submit" variant="primary">
                Update Part
              </ActionButton>
              <ActionButton
                Element="button"
                type="button"
                variant="ghost"
                onClick={() => {
                  if (!canEdit()) return
                  account.editPart(draft)
                  setProblem('')
                  heading.current?.focus()
                }}
              >
                Cancel
              </ActionButton>
            </div>
          )}
        </fieldset>
      )
    )

  return (
    <div className={styles.partsStep}>
      <div className={styles.body}>
        <div className={styles.composer}>
          <div className={styles.inline}>
            <h3 ref={heading} tabIndex={-1} id={id + '-heading'}>
              Parts in this job
            </h3>
            <span
              className={styles.count}
              aria-label={`${rows.length} ${rows.length === 1 ? 'part' : 'parts'}`}
            >
              {rows.length}
            </span>
            {remaining > 0 && (
              <span className="text-xs font-semibold">
                {remaining} remaining
              </span>
            )}
          </div>
          <ul
            ref={partList}
            className={styles.list}
            aria-labelledby={id + '-heading'}
          >
            {rows.map((part) => {
              if ('id' in part) {
                const card = part
                return (
                  <li key={card.id}>
                    <PendingCard
                      account={account}
                      files={files}
                      revision={revision}
                      catalog={catalog}
                      card={card}
                      duplicates={card.part && duplicates.get(card.part.entry)}
                      entries={availableModels.filter(
                        (entry) => entry === card.entry || !reserved.has(entry)
                      )}
                      disabled={pending || busy}
                      foreignProject={foreignProject}
                      onCancel={() => {
                        if (!canEdit()) return
                        flushSync(() =>
                          account.cancelPendingPart(draft, card.id)
                        )
                        if (addButton.current) addButton.current.focus()
                        else heading.current?.focus()
                      }}
                      onDone={(entry) => {
                        setFeedback('Added ' + entry + ' to this job.')
                        heading.current?.focus()
                      }}
                    />
                  </li>
                )
              }
              const status = incomplete.has(part) ? 'Incomplete' : 'Complete'
              const row = partSpecs(part)
              const editing = edit?.part === part
              const model = editing ? edit.model : part
              const change =
                draft.picking === undefined && revision?.modelChange(model)
              return (
                <li
                  key={part.entry}
                  className={styles.part}
                  data-editing={editing}
                >
                  <div className={styles.partHeader}>
                    <button
                      type="button"
                      className={styles.rowToggle}
                      aria-label={`Edit ${model.entry}`}
                      aria-expanded={editing}
                      aria-controls={editing ? id + '-editor' : undefined}
                      onClick={() => editPart(part)}
                      disabled={pending || busy || draft.picking !== undefined}
                    >
                      <PartIcon status={status} />
                      <strong>{model.entry}</strong>
                    </button>
                    <PartStatus status={status} />
                    {(!revision || parts.length > 1) && (
                      <ActionButton
                        Element="button"
                        type="button"
                        variant="ghost"
                        size="sm"
                        iconOnly
                        className={styles.remove}
                        aria-label={`Remove ${model.entry}`}
                        title="Remove from this job"
                        onClick={() => removePart(part)}
                        disabled={
                          pending || busy || draft.picking !== undefined
                        }
                      >
                        <CustomIcon name="trash" aria-hidden />
                      </ActionButton>
                    )}
                  </div>
                  <ModelWarnings
                    part={model}
                    duplicates={duplicates.get(model.entry)}
                  />
                  {change && (
                    <div className="grid min-w-0 gap-2 rounded-md border border-warn-70 bg-warn-10/30 p-2 text-sm dark:border-warn-80 dark:bg-warn-80/20">
                      <strong
                        role="status"
                        className="flex items-center gap-1.5 text-warn-70 dark:text-warn-20"
                      >
                        <CustomIcon
                          name="triangleExclamation"
                          className="size-4 shrink-0"
                          aria-hidden
                        />
                        Model has changed
                      </strong>
                      {editing && (
                        <>
                          <p className="m-0">
                            The saved model or an imported file differs from the
                            submitted version. To include it, choose Update
                            model, then Update Part.
                          </p>
                          <div className={styles.actions}>
                            <ActionButton
                              Element="button"
                              type="button"
                              variant="primary"
                              disabled={pending || busy}
                              onClick={() =>
                                void change.update().catch(reportRejection)
                              }
                            >
                              {busy ? 'Analyzing part…' : 'Update model'}
                            </ActionButton>
                            <ActionButton
                              Element="button"
                              type="button"
                              variant="secondary"
                              disabled={pending || busy}
                              onClick={change.keep}
                            >
                              Keep submitted version
                            </ActionButton>
                          </div>
                        </>
                      )}
                    </div>
                  )}
                  {revision && model.project.version && (
                    <p className={styles.meta}>
                      Saved version {model.project.version}
                    </p>
                  )}
                  {editing ? (
                    <form onSubmit={savePart}>{fields}</form>
                  ) : (
                    <>
                      <p className={styles.meta}>
                        Qty {row.fields.quantity} · {row.fields.material} ·{' '}
                        {row.fields.finish}
                      </p>
                      {row.fields.notes && (
                        <p className={styles.meta}>{row.fields.notes}</p>
                      )}
                      {!!part.drawings?.length && (
                        <p className={styles.meta}>
                          <strong>Supporting PDFs:</strong>{' '}
                          {part.drawings.map(({ path }) => path).join(', ')}
                        </p>
                      )}
                    </>
                  )}
                </li>
              )
            })}
          </ul>
          <output className="sr-only">{feedback}</output>
        </div>
        {problem && (
          <p ref={alert} tabIndex={-1} role="alert" className={styles.message}>
            {problem}
          </p>
        )}
        {parts.length + cards.length < 100 &&
          (canPick ? (
            <ActionButton
              Element="button"
              type="button"
              variant="secondary"
              ref={addButton}
              className="self-start"
              disabled={pending || busy || draft.picking !== undefined}
              onClick={startAdding}
            >
              <CustomIcon name="plus" aria-hidden className="size-4" />
              Add a Part
            </ActionButton>
          ) : (
            !cards.length &&
            !edit && (
              <p className={styles.note}>
                {foreignProject
                  ? otherProject
                  : !project
                    ? 'Open a project from Libraries to choose a model.'
                    : !entries.length
                      ? 'This project does not have any KCL, STEP, or STP models in Project Files.'
                      : 'All models are in this job.'}
              </p>
            )
          ))}
        {!edit && !revision && !entries.length && !foreignProject && (
          <FileUploadHelp />
        )}
        {edit && switchTarget && (
          <Dialog
            open
            initialFocus={keepButton}
            onClose={() => resolveSwitch('keep')}
            className="relative z-50"
          >
            <div aria-hidden="true" className="fixed inset-0 bg-black/40" />
            <div className="fixed inset-0 flex items-center justify-center p-4">
              <Dialog.Panel className="studio-dialog flex max-h-full w-full min-w-0 max-w-md flex-col gap-3 overflow-auto p-4 text-sm text-default [overflow-wrap:anywhere]">
                <Dialog.Title className="text-base font-semibold">
                  Save changes to {edit.part.entry}?
                </Dialog.Title>
                <Dialog.Description>
                  Save or discard your changes before editing{' '}
                  {switchTarget.entry}.
                </Dialog.Description>
                <div className="flex flex-wrap justify-end gap-2">
                  <ActionButton
                    Element="button"
                    type="button"
                    variant="secondary"
                    ref={keepButton}
                    onClick={() => resolveSwitch('keep')}
                  >
                    Keep editing
                  </ActionButton>
                  <ActionButton
                    Element="button"
                    type="button"
                    variant="destructive"
                    onClick={() => resolveSwitch('discard')}
                  >
                    Discard changes
                  </ActionButton>
                  <ActionButton
                    Element="button"
                    type="button"
                    variant="primary"
                    onClick={() => resolveSwitch('save')}
                  >
                    Save and continue
                  </ActionButton>
                </div>
              </Dialog.Panel>
            </div>
          </Dialog>
        )}
      </div>
      {revision ? (
        revision.footer(checkPending)
      ) : (
        <footer className={styles.footer}>
          {discard}
          {(!parts.length || cards.length > 0) && (
            <p className={styles.note}>
              {cards.length
                ? 'Choose Done or Cancel on each unfinished part.'
                : 'Add at least one part to continue.'}
            </p>
          )}
          <ActionButton
            Element="button"
            type="button"
            variant={cards.length || dirty ? 'secondary' : 'primary'}
            disabled={
              (!parts.length && !cards.length) || pending || busy || reading
            }
            aria-label={returning ? undefined : 'Next: Shipping'}
            onClick={next}
          >
            {returning ? 'Return to Review' : 'Next'}
          </ActionButton>
        </footer>
      )}
    </div>
  )
}
