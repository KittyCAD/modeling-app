import { useSignals } from '@preact/signals-react/runtime'
import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import type {
  FactoryAccount,
  FactoryDraft,
  PartSpecs,
} from '@src/lib/manufacturing/account'
import { type Catalog, lineForPart } from '@src/lib/manufacturing/api'
import { type Binding, usePartPicker } from '@src/lib/manufacturing/PartPicker'
import {
  FileUploadHelp,
  ModelError,
  StepUploadHelp,
} from '@src/lib/manufacturing/Portal'
import {
  type Drawing,
  EngineUnavailableError,
  isProjectPdf,
  type Part,
  sameProject,
  selectionError,
} from '@src/lib/manufacturing/part'
import { Specifications } from '@src/lib/manufacturing/Specifications'
import { isErr, reportRejection } from '@src/lib/trap'
import type { ChangeEvent, FormEvent } from 'react'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import styles from './PartsStep.module.css'

const specKeys = ['material', 'finish', 'quantity', 'notes'] as const
const otherProject = "Parts from other projects aren't supported at this time."
const changedDraft = 'The quote changed in another pane. Try again.'

function fieldName(entry: string, key: string) {
  return `${entry}:${key}`
}

function availablePDFs(part: Part | undefined) {
  return part?.project?.pdfs.filter(isProjectPdf) ?? []
}

function currentDrawing(part: Part, drawing: Drawing) {
  return (
    !drawing.pending &&
    isProjectPdf(drawing.path) &&
    part.project?.pdfs.includes(drawing.path)
  )
}

function partSpecs(part: Part, fields: Readonly<Record<string, string>> = {}) {
  return {
    fields: Object.fromEntries(
      specKeys.map((key) => [
        key,
        fields[fieldName(part.entry, key)] ?? (key === 'quantity' ? '1' : ''),
      ])
    ),
    pdfs: (part.drawings ?? [])
      .filter((drawing) => currentDrawing(part, drawing))
      .map(({ path }) => path),
  }
}

function hasEdits(specs: PartSpecs, saved: PartSpecs) {
  return (
    specKeys.some((key) => specs.fields[key] !== saved.fields[key]) ||
    specs.pdfs.length !== saved.pdfs.length ||
    specs.pdfs.some((path) => !saved.pdfs.includes(path))
  )
}

export function PartsStep({
  account,
  binding,
  catalog,
  onNext,
}: {
  account: FactoryAccount
  binding?: Binding
  catalog: Catalog
  onNext: () => void
}) {
  useSignals()
  const draft = account.draft.value
  const parts = draft.parts ?? []
  const { candidate, editing: edit } = draft
  const first = parts[0] ?? candidate
  // Only the request belongs to the initiating picker. Its result is shared.
  const [request, setRequest] = useState<{
    entry: string
    draft: FactoryDraft
  }>()
  const [problem, setProblem] = useState('')
  const [feedback, setFeedback] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  const alert = useRef<HTMLParagraphElement>(null)
  const modelSelect = useRef<HTMLSelectElement>(null)
  const nextButton = useRef<HTMLButtonElement>(null)
  const focusEdit = useRef(false)
  const id = useId()
  const pending =
    account.pending.value || account.uncertain.value || !!draft.copyUncertain

  const { entries, chooseProjectPart, project, busy, isStep, error } =
    usePartPicker({
      binding,
      select(part, projectRoot) {
        if (!canWrite()) {
          setProblem(changedDraft)
          return
        }
        const current = binding?.opening.project.peek()
        if (
          !current ||
          projectRoot !== current.contents.path ||
          !part.project ||
          !sameProject(part.project, {
            root: projectRoot,
            id: current.storage?.projectId,
          })
        ) {
          setProblem(otherProject)
          return
        }
        const issue = partIssue(part)
        if (issue) {
          setProblem(issue)
          return
        }
        account.draft.value = {
          ...draft,
          opening: binding?.opening,
          candidate: part,
          fields: withoutCandidate(),
          projectRoot,
        }
        setRequest(undefined)
      },
    })

  function canWrite() {
    return (
      !account.lifetime.aborted &&
      account.draft.peek() === draft &&
      !account.pending.peek() &&
      !account.uncertain.peek() &&
      !draft.copyUncertain
    )
  }

  function canEdit() {
    return !account.readingPart.peek() && canWrite()
  }

  function partIssue(part: Part, original?: Part) {
    const otherParts = parts.filter((item) => item !== original)
    const anchor = otherParts[0]?.project
    if (anchor && part.project && !sameProject(anchor, part.project))
      return otherProject
    return selectionError([...otherParts, part], 'draft')
  }

  const foreignProject =
    !!first?.project &&
    !!project &&
    !sameProject(first.project, {
      root: project.contents.path,
      id: project.storage?.projectId,
    })
  const sourceName = first?.source ?? project?.metadata.title
  const cloud = first ? !!first.project?.id : !!project?.storage?.projectId
  const provenance = cloud
    ? first?.project?.transferToOrgId
      ? 'Personal Cloud'
      : account.org
        ? `Zoo Cloud · ${account.owner}`
        : 'Zoo Cloud'
    : 'Local'
  const requested = request?.draft === draft ? request.entry : undefined
  const picking = error ? undefined : requested
  const selection = picking ?? candidate?.entry
  const added = new Set(parts.map((item) => item.entry))
  const availableModels = entries.filter((entry) => !added.has(entry))
  const part = edit?.part ?? (picking ? undefined : candidate)
  const specs = edit?.specs ?? (part && partSpecs(part, draft.fields))
  const dirty =
    !!edit && hasEdits(edit.specs, partSpecs(edit.part, draft.fields))
  const pdfs = availablePDFs(part)
  const staleDrawing =
    part?.drawings?.some((drawing) => !currentDrawing(part, drawing)) ?? false
  const canPick = !!project && !foreignProject && availableModels.length > 0
  const modelValue =
    selection && canPick && availableModels.includes(selection) ? selection : ''
  const unavailableEntry = !!selection && !modelValue
  const readingError = requested && error
  const engineUnavailable = readingError instanceof EngineUnavailableError
  const showSpecs = !!part && !!specs && (!!edit || !unavailableEntry)

  // A canceled file read must leave the picker ready to select that file again.
  useLayoutEffect(() => {
    setRequest(undefined)
    setProblem('')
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
    if (focusEdit.current) heading.current?.focus()
    focusEdit.current = false
  }, [edit?.part])

  function withoutCandidate() {
    if (!candidate) return draft.fields
    const fields = { ...draft.fields }
    for (const key of specKeys) delete fields[fieldName(candidate.entry, key)]
    return fields
  }

  function clearSelection(focus: 'picker' | 'next' = 'picker') {
    if (!canEdit()) return
    if (candidate)
      account.draft.value = {
        ...draft,
        opening: parts.length ? draft.opening : undefined,
        candidate: undefined,
        fields: withoutCandidate(),
        projectRoot: parts[0]?.project.root,
      }
    setRequest(undefined)
    setProblem('')
    if (focus === 'next' && parts.length) nextButton.current?.focus()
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
    if (
      candidate &&
      hasEdits(
        partSpecs(candidate, draft.fields),
        partSpecs({ ...candidate, drawings: [] })
      )
    ) {
      setProblem(
        'Add this part or clear the selection before choosing another model.'
      )
      return
    }
    setRequest({ entry, draft })
    setProblem('')
    setFeedback('')
    void chooseProjectPart(entry).catch(reportRejection)
  }

  function editPart(part: Part) {
    if (!canEdit()) return
    if (part === edit?.part) {
      heading.current?.focus()
      return
    }
    if (dirty) {
      setProblem('Save or cancel your changes before editing another part.')
      return
    }
    focusEdit.current = true
    account.draft.value = {
      ...draft,
      editing: { part, specs: partSpecs(part, draft.fields) },
    }
    setProblem('')
    setFeedback('')
  }

  function removePart(part: Part) {
    if (!canEdit() || !parts.includes(part)) return
    const remaining = parts.filter((item) => item !== part)
    const fields = { ...draft.fields }
    for (const key of specKeys) delete fields[fieldName(part.entry, key)]
    account.draft.value = {
      ...draft,
      parts: remaining,
      fields,
      order: undefined,
      opening: remaining.length || candidate ? draft.opening : undefined,
      projectRoot: remaining[0]?.project?.root ?? candidate?.project.root,
      editing: edit?.part === part ? undefined : edit,
    }
    setRequest(undefined)
    setProblem('')
    setFeedback(`Removed ${part.entry}.`)
  }

  function changeSpecs(next: PartSpecs) {
    if (!canEdit() || !part) return
    if (edit) {
      account.draft.value = { ...draft, editing: { ...edit, specs: next } }
    } else {
      const fields = { ...draft.fields }
      for (const key of specKeys)
        fields[fieldName(part.entry, key)] = next.fields[key] ?? ''
      account.draft.value = {
        ...draft,
        candidate: {
          ...part,
          drawings: next.pdfs.map((path) => ({ path })),
        },
        fields,
      }
    }
    setProblem('')
  }

  function input(name: string, fallback = '') {
    return {
      name,
      value: specs?.fields[name] ?? fallback,
      onChange(
        event: ChangeEvent<
          HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
        >
      ) {
        if (specs)
          changeSpecs({
            ...specs,
            fields: { ...specs.fields, [name]: event.currentTarget.value },
          })
      },
    }
  }

  function savePart(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!part || !specs || !canEdit() || !showSpecs) return
    if (edit && !parts.includes(edit.part)) {
      setProblem(changedDraft)
      return
    }
    if (!part.project) {
      setProblem('Remove this part and choose a KCL model from Project Files.')
      return
    }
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
    const picked: Part = {
      ...part,
      drawings: pdfs
        .filter((path) => specs.pdfs.includes(path))
        .map((path) => ({ path })),
    }
    const issue = partIssue(picked, edit?.part)
    if (issue) {
      setProblem(issue)
      return
    }
    const line = lineForPart(picked, catalog, (key) => specs.fields[key] ?? '')
    if (isErr(line)) {
      setProblem(line.message)
      return
    }
    const fields = { ...draft.fields }
    for (const key of specKeys)
      fields[fieldName(picked.entry, key)] = String(line[key] ?? '')
    account.draft.value = {
      ...draft,
      parts: edit
        ? parts.map((item) => (item === edit.part ? picked : item))
        : [...parts, picked],
      candidate: edit ? candidate : undefined,
      editing: undefined,
      fields,
      projectRoot: picked.project.root,
      order: undefined,
    }
    setRequest(undefined)
    setProblem('')
    setFeedback(
      edit ? `Updated ${picked.entry}.` : `Added ${picked.entry} to this job.`
    )
    heading.current?.focus()
  }

  function next() {
    if (!canEdit() || !parts.length) return
    if (dirty) {
      setProblem('Save or cancel your part changes before continuing.')
      return
    }
    if (selection) {
      if (edit) account.draft.value = { ...draft, editing: undefined }
      setProblem('Add this part or clear the selection to continue.')
      return
    }
    const issue = selectionError(parts, 'draft')
    if (issue) {
      setProblem(issue)
      return
    }
    if (
      parts.some((part) => part.drawings?.some((d) => !currentDrawing(part, d)))
    ) {
      setProblem(
        'Edit the part and choose PDFs from its saved version before continuing.'
      )
      return
    }
    onNext()
  }

  return (
    <div className={styles.partsStep}>
      <div className={styles.body}>
        {sourceName && (
          <div className={styles.project}>
            <h3 title={sourceName}>{sourceName}</h3>
            <small>
              <CustomIcon name={cloud ? 'cloud' : 'folder'} aria-hidden />
              {provenance}
            </small>
          </div>
        )}
        <section className={styles.section} aria-labelledby={id + '-heading'}>
          <div className={styles.inline}>
            <h3 id={id + '-heading'}>Parts in this job</h3>
            <span
              className={styles.count}
              aria-label={`${parts.length} ${parts.length === 1 ? 'part' : 'parts'}`}
            >
              {parts.length}
            </span>
          </div>
          {parts.length ? (
            <ul className={styles.list}>
              {parts.map((part) => {
                const row = partSpecs(part, draft.fields)
                return (
                  <li
                    key={part.entry}
                    className={styles.part}
                    data-editing={edit?.part === part}
                  >
                    <div className={styles.partHeader}>
                      <button
                        type="button"
                        className={styles.rowToggle}
                        aria-label={`Edit ${part.entry}`}
                        aria-expanded={edit?.part === part}
                        aria-controls={id + '-editor'}
                        onClick={() => editPart(part)}
                        disabled={pending || busy}
                      >
                        <CustomIcon
                          className={styles.modelIcon}
                          name="model"
                          aria-hidden
                        />
                        <strong>{part.entry}</strong>
                      </button>
                      <ActionButton
                        Element="button"
                        type="button"
                        variant="ghost"
                        size="sm"
                        iconOnly
                        className={styles.remove}
                        aria-label={`Remove ${part.entry}`}
                        title="Remove from this job"
                        onClick={() => removePart(part)}
                        disabled={pending || busy}
                      >
                        <CustomIcon name="trash" aria-hidden />
                      </ActionButton>
                    </div>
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
                  </li>
                )
              })}
            </ul>
          ) : (
            <p className={styles.empty}>No parts added yet.</p>
          )}
          <output className={styles.feedback}>{feedback}</output>
        </section>
        <form
          id={id + '-editor'}
          className={styles.composer}
          onSubmit={savePart}
        >
          <h3 ref={heading} tabIndex={-1}>
            {edit
              ? 'Edit part'
              : parts.length
                ? 'Choose another part'
                : 'Choose a part'}
          </h3>
          {edit ? (
            <div className={styles.modelStatic}>
              <CustomIcon
                className={styles.modelIcon}
                name="model"
                aria-hidden
              />
              <span>{edit.part.entry}</span>
            </div>
          ) : (
            <div className={styles.section}>
              <label className={styles.picker}>
                Project Files
                <span className={styles.selectWrap}>
                  <CustomIcon
                    className={styles.modelIcon}
                    name="model"
                    aria-hidden
                  />
                  <select
                    ref={modelSelect}
                    value={modelValue}
                    aria-describedby={id + (readingError ? '-error' : '-guide')}
                    aria-invalid={!!readingError && !engineUnavailable}
                    disabled={pending || busy || !canPick}
                    aria-busy={busy}
                    onChange={(event) => choose(event.currentTarget.value)}
                  >
                    <option value="">Select a KCL model</option>
                    {canPick &&
                      availableModels.map((entry) => (
                        <option key={entry}>{entry}</option>
                      ))}
                  </select>
                </span>
              </label>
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
                        : parts.length && !selection
                          ? 'Select another saved KCL model, or select a part above to change its quantity.'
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
              {isStep ? (
                <StepUploadHelp />
              ) : !entries.length && !foreignProject ? (
                <FileUploadHelp />
              ) : null}
            </div>
          )}
          {showSpecs && (
            <fieldset disabled={pending || busy} className={styles.fields}>
              <div className={styles.specifications}>
                <Specifications catalog={catalog} input={input} />
                <label>
                  Notes (optional)
                  <textarea
                    {...input('notes')}
                    rows={1}
                    placeholder="Tolerances, special requests…"
                  />
                </label>
              </div>
              {staleDrawing && (
                <p className={styles.note}>
                  Some PDFs are from an earlier version. Choose from the PDFs
                  below, or save to remove the earlier PDFs.
                </p>
              )}
              {pdfs.length > 0 && specs && (
                <details className={styles.drawings} key={part?.entry}>
                  <summary>
                    Supporting PDFs (optional)
                    {specs.pdfs.length
                      ? ` · ${specs.pdfs.length} selected`
                      : ''}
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
                  {edit ? 'Save part' : 'Add part'}
                </ActionButton>
                {edit && (
                  <ActionButton
                    Element="button"
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      if (!canEdit()) return
                      account.draft.value = { ...draft, editing: undefined }
                      setProblem('')
                      heading.current?.focus()
                    }}
                  >
                    Cancel
                  </ActionButton>
                )}
              </div>
            </fieldset>
          )}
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
        </form>
      </div>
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
          aria-label="Next: Shipping"
          onClick={next}
        >
          Next
        </ActionButton>
      </footer>
    </div>
  )
}
