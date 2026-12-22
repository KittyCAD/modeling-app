import { Dialog } from '@headlessui/react'
import { flushSync } from 'react-dom'
import { useSignals } from '@preact/signals-react/runtime'
import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import type {
  FactoryAccount,
  FactoryDraft,
} from '@src/lib/manufacturing/account'
import type { Catalog } from '@src/lib/manufacturing/api'
import {
  availablePDFs,
  canReturnToReview,
  type DraftPart,
  hasCandidateEdits,
  hasStaleDrawing,
  type PartSpecs,
  partSpecs,
  hasPartEdits,
} from '@src/lib/manufacturing/draft'
import {
  type Binding,
  ProjectFilesSelect,
  RevisionModelPicker,
  usePartPicker,
} from '@src/lib/manufacturing/PartPicker'
import {
  FileUploadHelp,
  ModelError,
  StepUploadHelp,
} from '@src/lib/manufacturing/Portal'
import {
  type Drawing,
  EngineUnavailableError,
  sameProject,
} from '@src/lib/manufacturing/part'
import { Specifications } from '@src/lib/manufacturing/Specifications'
import { isErr, reportRejection } from '@src/lib/trap'
import type { FormEvent, ReactNode } from 'react'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import styles from './PartsStep.module.css'

const otherProject = "Parts from other projects aren't supported at this time."

export function PartsStep({
  account,
  binding,
  catalog,
  onNext,
  revision,
}: {
  account: FactoryAccount
  binding?: Binding
  catalog: Catalog
  onNext: () => Error | undefined
  revision?: {
    modelChange: (
      part: DraftPart
    ) => { keep: () => void; update: () => Promise<void> } | undefined
    renderDrawings: (
      part: DraftPart,
      update: (drawings: Drawing[] | undefined) => void
    ) => ReactNode
    footer: ReactNode
  }
}) {
  useSignals()
  const draft = account.draft.value
  const parts = draft.parts ?? []
  const returning = canReturnToReview(draft, catalog)
  const { candidate, editing: edit } = draft
  const first = parts[0] ?? candidate
  // Only the request belongs to the initiating picker. Its result is shared.
  const [request, setRequest] = useState<{
    entry: string
    draft: FactoryDraft
  }>()
  const [warning, setWarning] = useState<{
    draft: FactoryDraft
    message: string
  }>()
  const problem = warning?.draft === draft ? warning.message : ''
  function setProblem(message: string) {
    setWarning(message ? { draft: account.draft.peek(), message } : undefined)
  }
  const [adding, setAdding] = useState(false)
  const [feedback, setFeedback] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  const alert = useRef<HTMLParagraphElement>(null)
  const modelSelect = useRef<HTMLSelectElement>(null)
  const nextButton = useRef<HTMLButtonElement>(null)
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

  const { entries, chooseProjectPart, project, busy, isStep, error } =
    usePartPicker({
      binding,
      revision: !!revision,
      onReadError(entry) {
        if (!candidate || account.draft.peek() !== draft) return
        account.clearCandidate(draft, 'rejected')
        setRequest({ entry, draft: account.draft.peek() })
      },
      select(part) {
        const issue = account.chooseCandidate(draft, part, binding?.opening)
        if (issue) {
          setProblem(issue.message)
          return
        }
        setRequest(undefined)
      },
    })

  const canEdit = () => account.canReplace(draft)

  const foreignProject =
    !!first?.project &&
    !!project &&
    !sameProject(first.project, {
      root: project.contents.path,
      id: project.storage?.projectId,
    })
  const requested = request?.draft === draft ? request.entry : undefined
  const picking = error ? undefined : requested
  const selection = picking ?? candidate?.entry
  const added = new Set(parts.map((item) => item.entry))
  const availableModels = entries.filter((entry) => !added.has(entry))
  const part = edit?.model ?? (picking ? undefined : candidate)
  const specs = part && partSpecs(part)
  const dirty = hasPartEdits(draft)
  const pdfs = availablePDFs(part)
  const staleDrawing = part && hasStaleDrawing(part)
  const canPick = !!project && !foreignProject && availableModels.length > 0
  const showPicker =
    !parts.length || adding || busy || !!candidate || !!requested
  function startAdding() {
    // Native pickers require the original click's user activation.
    flushSync(() => setAdding(true))
    const select = modelSelect.current
    if (!select || select.disabled) return
    select.focus()
    try {
      select.showPicker?.()
    } catch (error) {
      // Embedded previews may deny access to the native picker.
      if (!(error instanceof DOMException)) reportRejection(error)
    }
  }
  const modelValue =
    selection && canPick && availableModels.includes(selection) ? selection : ''
  const unavailableEntry = !!selection && !modelValue
  const readingError = requested && error
  const engineUnavailable = readingError instanceof EngineUnavailableError
  const showSpecs = !!part && !!specs && (!!edit || !unavailableEntry)

  // A canceled file read must leave the picker ready to select that file again.
  useLayoutEffect(() => {
    setRequest(undefined)
    setAdding(false)
    setWarning(undefined)
  }, [
    binding?.opening,
    binding?.activePath,
    project?.contents.path,
    project?.storage?.projectId,
  ])

  useLayoutEffect(() => {
    if (problem) alert.current?.focus()
  }, [problem])

  useLayoutEffect(() => {
    if (focusEdit.current) editor.current?.querySelector('select')?.focus()
    focusEdit.current = false
  }, [edit?.part, draft.picking])

  function clearSelection(focus: 'picker' | 'next' = 'picker') {
    if (!canEdit()) return
    setAdding(false)
    if (candidate) account.clearCandidate(draft, 'canceled')
    setRequest(undefined)
    setProblem('')
    if (focus === 'next' && parts.length) nextButton.current?.focus()
    else if (parts.length) heading.current?.focus()
    else if (canPick) modelSelect.current?.focus()
    else heading.current?.focus()
  }

  function choose(entry: string) {
    if (!canEdit() || !canPick) return
    if (!entry) {
      clearSelection()
      return
    }
    if (!availableModels.includes(entry)) return
    if (candidate && hasCandidateEdits(candidate)) {
      setProblem(
        'Add this part or clear the selection before choosing another model.'
      )
      return
    }
    setAdding(false)
    setRequest({ entry, draft })
    setProblem('')
    setFeedback('')
    void chooseProjectPart(entry).catch(reportRejection)
  }

  function editPart(part: DraftPart) {
    if (!canEdit()) return
    if (revision && candidate) {
      setProblem(
        'Add this part or clear the selection before editing another part.'
      )
      return
    }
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
    setAdding(false)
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
    setRequest(undefined)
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
    if (
      !part ||
      !specs ||
      !canEdit() ||
      !showSpecs ||
      draft.picking !== undefined
    )
      return
    const opening = binding?.opening
    const currentProject = opening?.project.peek()
    if (
      !edit &&
      (!opening ||
        opening.signal.aborted ||
        !currentProject ||
        unavailableEntry ||
        !sameProject(part.project, {
          root: currentProject.contents.path,
          id: currentProject.storage?.projectId,
        }))
    ) {
      setProblem('Open the original project and choose its KCL model again.')
      return
    }
    const issue = account.savePart(draft, catalog)
    if (isErr(issue)) {
      setProblem(issue.message)
      return
    }
    setRequest(undefined)
    setProblem('')
    setFeedback(
      edit ? `Updated ${part.entry}.` : `Added ${part.entry} to this job.`
    )
    heading.current?.focus()
    return true
  }

  function next() {
    if (!canEdit() || !parts.length) return
    if (dirty) {
      setProblem('Save or cancel your part changes before continuing.')
      return
    }
    if (selection) {
      if (edit) account.editPart(draft)
      setProblem('Add this part or clear the selection to continue.')
      return
    }
    const issue = onNext()
    if (issue) setProblem(issue.message)
  }

  const fields =
    revision && edit && draft.picking !== undefined ? (
      <div id={id + '-editor'}>
        <RevisionModelPicker
          binding={binding}
          parts={parts.map((item) => (item === edit.part ? edit.model : item))}
          index={draft.picking}
          select={(selected) => {
            if (account.draft.peek() !== draft) return
            focusEdit.current = true
            const issue = account.selectModel(draft, selected, binding?.opening)
            setProblem(issue?.message ?? '')
          }}
          onBack={() => {
            focusEdit.current = true
            account.pickModel(draft)
          }}
        />
      </div>
    ) : (
      showSpecs && (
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
                if (canEdit())
                  account.pickModel(draft, parts.indexOf(edit.part))
              }}
            >
              Replace model
            </ActionButton>
          )}
          <div className={styles.specifications}>
            <Specifications
              catalog={catalog}
              fields={specs.fields}
              onChange={(fields) => changeSpecs({ ...specs, fields })}
            />
          </div>
          {revision &&
            revision.renderDrawings(part, (drawings) => {
              if (canEdit()) account.revisePart(draft, part, { drawings })
            })}
          {!revision && staleDrawing && (
            <p className={styles.note}>
              Some PDFs are from an earlier version. Choose from the PDFs below,
              or save to remove the earlier PDFs.
            </p>
          )}
          {!revision && pdfs.length > 0 && (
            <details className={styles.drawings} key={part?.entry}>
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
          <div className={styles.actions}>
            <ActionButton Element="button" type="submit" variant="primary">
              {edit ? 'Update Part' : 'Add part'}
            </ActionButton>
            {edit && (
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
            )}
          </div>
        </fieldset>
      )
    )

  return (
    <div className={styles.partsStep}>
      <div className={styles.body}>
        <form
          className={styles.composer}
          aria-labelledby={id + '-heading'}
          onSubmit={savePart}
        >
          <div className={styles.inline}>
            <h3 ref={heading} tabIndex={-1} id={id + '-heading'}>
              Parts in this job
            </h3>
            <span
              className={styles.count}
              aria-label={`${parts.length} ${parts.length === 1 ? 'part' : 'parts'}`}
            >
              {parts.length}
            </span>
          </div>
          {parts.length > 0 && (
            <ul className={styles.list}>
              {parts.map((part) => {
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
                        disabled={
                          pending || busy || draft.picking !== undefined
                        }
                      >
                        <CustomIcon
                          className={styles.modelIcon}
                          name="model"
                          aria-hidden
                        />
                        <strong>{model.entry}</strong>
                      </button>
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
                              The saved KCL or an imported file differs from the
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
                      fields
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
          )}
          <output className="sr-only">{feedback}</output>
          {parts.length < 100 &&
            !showPicker &&
            !edit &&
            (canPick ? (
              <ActionButton
                Element="button"
                type="button"
                variant="secondary"
                size="sm"
                className="justify-self-start"
                disabled={pending}
                onClick={startAdding}
              >
                <CustomIcon name="plus" aria-hidden className="size-4" />
                Add part
              </ActionButton>
            ) : (
              <p className={styles.note}>
                {foreignProject
                  ? otherProject
                  : project
                    ? 'All KCL models are in this job.'
                    : 'Open the original project to add another part.'}
              </p>
            ))}
          {!edit && showPicker && (
            <div className={styles.section}>
              <ProjectFilesSelect
                ref={modelSelect}
                entries={canPick ? availableModels : []}
                value={modelValue}
                aria-describedby={id + (readingError ? '-error' : '-guide')}
                aria-invalid={!!readingError && !engineUnavailable}
                disabled={pending || busy || !canPick}
                aria-busy={busy}
                onChange={(event) => choose(event.currentTarget.value)}
              />
              <p
                id={id + '-guide'}
                className={styles.note}
                hidden={!!readingError}
              >
                {!project
                  ? 'Open a project from Libraries to choose a KCL model.'
                  : !entries.length
                    ? 'This project does not have any KCL models in Project Files.'
                    : foreignProject
                      ? null
                      : !availableModels.length
                        ? 'All KCL models are in this job. Select a part above to change its quantity.'
                        : 'Use a saved KCL model with one solid body.'}
              </p>
              {foreignProject && (
                <p role="alert" className={styles.message}>
                  {otherProject}
                </p>
              )}
              {busy && <output className={styles.note}>Analyzing part…</output>}
              {unavailableEntry && !busy && !foreignProject && project && (
                <p className={styles.note}>
                  Choose a saved KCL model from Project Files.
                </p>
              )}
              {readingError && (
                <ModelError
                  issue={readingError}
                  onRetry={
                    engineUnavailable &&
                    !busy &&
                    !pending &&
                    canPick &&
                    availableModels.includes(readingError.entry)
                      ? () => choose(readingError.entry)
                      : undefined
                  }
                  id={id + '-error'}
                  className={styles.message}
                />
              )}
              {!revision && isStep ? (
                <StepUploadHelp />
              ) : !entries.length && !foreignProject ? (
                <FileUploadHelp />
              ) : null}
            </div>
          )}
          {!edit && fields}
          {problem && (
            <p
              ref={alert}
              tabIndex={-1}
              role="alert"
              className={styles.message}
            >
              {problem}
            </p>
          )}
          {!edit &&
            selection &&
            !busy &&
            (problem || unavailableEntry || readingError) && (
              <div className={styles.actions}>
                <ActionButton
                  Element="button"
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={pending}
                  onClick={() => clearSelection('next')}
                >
                  Clear selection
                </ActionButton>
              </div>
            )}
          {adding && !edit && !candidate && !busy && (
            <ActionButton
              Element="button"
              type="button"
              variant="ghost"
              size="sm"
              className="justify-self-start"
              onClick={() => clearSelection('next')}
            >
              Cancel
            </ActionButton>
          )}
        </form>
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
        revision.footer
      ) : (
        <footer className={styles.footer}>
          {!parts.length && (
            <p className={styles.note}>Add at least one part to continue.</p>
          )}
          <ActionButton
            Element="button"
            ref={nextButton}
            type="button"
            variant={selection || dirty ? 'secondary' : 'primary'}
            disabled={!parts.length || pending || busy}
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
