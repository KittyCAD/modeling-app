import { useSignals } from '@preact/signals-react/runtime'
import { ActionButton } from '@src/components/ActionButton'
import { Spinner } from '@src/components/Spinner'
import { CustomIcon } from '@src/components/CustomIcon'
import { useApp } from '@src/lib/boot'
import type {
  FactoryAccount,
  FactoryDraft,
} from '@src/lib/manufacturing/account'
import {
  type Catalog,
  type Delivery,
  deliveryFieldError,
  type Order,
} from '@src/lib/manufacturing/api'
import { AddressConfirmation } from '@src/lib/manufacturing/AddressConfirmation'
import { CloudQuoteDialog } from '@src/lib/manufacturing/CloudQuoteDialog'
import {
  type DeliveryField,
  type DraftPart,
  defaultRevision,
  shippingRevision,
  partFields,
  pendingDrawings,
  sameRevisionParts,
} from '@src/lib/manufacturing/draft'
import type { Binding } from '@src/lib/manufacturing/PartPicker'
import { PartsStep } from '@src/lib/manufacturing/PartsStep'
import { ModelError } from '@src/lib/manufacturing/Portal'
import {
  type Drawing,
  type ModelFile,
  BodyCheckError,
  needsCloudLibrary,
  type Part,
} from '@src/lib/manufacturing/part'
import { savedDrawings } from '@src/lib/manufacturing/project'
import { ShippingState } from '@src/lib/manufacturing/ShippingState'
import { Specifications } from '@src/lib/manufacturing/Specifications'
import type {
  AddressSuggestion,
  CloudReview,
  Submission,
} from '@src/lib/manufacturing/submission'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { isErr } from '@src/lib/trap'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import {
  newWorkspaceTabHistory,
  projectWorkspaceHref,
} from '@src/lib/workspaces/tabs'
import { routerService } from '@src/registry/contracts/router'
import { type ChangeEvent, useEffect, useId, useState } from 'react'
import toast from 'react-hot-toast'
import styles from './Factory.module.css'

function addressLabel({ contact, postal }: Delivery) {
  return [
    contact.recipient,
    contact.company,
    postal.street1,
    postal.street2,
    postal.city,
    postal.state,
    postal.zip,
    postal.country,
    contact.phone,
  ]
    .filter(Boolean)
    .join(', ')
}

const addressFields = [
  { name: 'recipient', label: 'Recipient', autoComplete: 'name' },
  { name: 'phone', label: 'Phone', autoComplete: 'tel' },
  {
    name: 'company',
    label: 'Company (optional)',
    autoComplete: 'organization',
  },
  { name: 'street1', label: 'Street address', autoComplete: 'address-line1' },
  { name: 'street2', label: 'Unit (optional)', autoComplete: 'address-line2' },
  { name: 'city', label: 'City', autoComplete: 'address-level2' },
] as const

function DeliveryFields({
  catalog,
  account,
}: {
  catalog: Catalog
  account: FactoryAccount
}) {
  const draft = account.draft.value
  const saved = defaultRevision(catalog)
  const revision = shippingRevision(draft, catalog)
  const input = (name: DeliveryField) => ({
    name,
    value: draft.delivery?.[name] ?? '',
    ref: (field: HTMLInputElement | HTMLSelectElement | null) => {
      if (field && name === 'zip') {
        field.setCustomValidity(
          field.validity.patternMismatch
            ? 'Please enter a valid US ZIP code, such as 12345 or 12345-6789.'
            : ''
        )
      }
      if (field && name === 'phone') {
        field.setCustomValidity(deliveryFieldError(name, field.value))
      }
    },
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
      account.setDelivery(draft, name, event.currentTarget.value),
  })
  return (
    <section className={styles.stack}>
      <h3 className={styles.caption}>US delivery</h3>
      {saved && (
        <div
          role="radiogroup"
          aria-label="Shipping address"
          className="flex flex-wrap gap-3"
        >
          <label className={styles.check}>
            <input
              type="radio"
              name="addressSource"
              checked={!!revision}
              onChange={() => account.setDelivery(draft, 'revision', saved)}
            />
            Use a saved address
          </label>
          <label className={styles.check}>
            <input
              type="radio"
              name="addressSource"
              checked={!revision}
              onChange={() => account.setDelivery(draft, 'revision', '')}
            />
            Enter a new address
          </label>
        </div>
      )}
      {revision && (
        <label>
          Shipping address
          <select {...input('revision')} value={revision}>
            {catalog.addresses.map((address) => (
              <option key={address.revision_id} value={address.revision_id}>
                {addressLabel(address)}
              </option>
            ))}
          </select>
        </label>
      )}
      {!revision && (
        <div className={styles.fields}>
          {addressFields.map(({ name, label, autoComplete }) => (
            <label
              key={name}
              className={name === 'company' ? 'col-span-full' : undefined}
            >
              {label}
              <input
                {...input(name)}
                type={name === 'phone' ? 'tel' : 'text'}
                autoComplete={'shipping ' + autoComplete}
                required={name !== 'company' && name !== 'street2'}
              />
            </label>
          ))}
          <div className={styles.stateZip}>
            <ShippingState
              value={draft.delivery?.state ?? ''}
              onChange={(code) => account.setDelivery(draft, 'state', code)}
            />
            <label>
              ZIP
              <input
                {...input('zip')}
                required
                autoComplete="shipping postal-code"
                pattern="[0-9]{5}(-?[0-9]{4})?"
              />
            </label>
          </div>
        </div>
      )}
      {!revision &&
        (account.org ? (
          <p className={styles.status}>
            This address is for this job only. Ask an organization admin to save
            it for future jobs.
          </p>
        ) : (
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={draft.delivery?.saveAddress === 'on'}
              onChange={(event) =>
                account.setDelivery(
                  draft,
                  'saveAddress',
                  event.currentTarget.checked ? 'on' : ''
                )
              }
            />
            Save this address for future jobs
          </label>
        ))}
      <label className={styles.check}>
        <input
          name="expedited"
          type="checkbox"
          checked={draft.delivery?.expedited === 'on'}
          onChange={(event) =>
            account.setDelivery(
              draft,
              'expedited',
              event.currentTarget.checked ? 'on' : ''
            )
          }
        />
        Request expedited shipping
      </label>
    </section>
  )
}

export function JobForm({
  onDiscardRevision,
  parts,
  account,
  change,
  binding,
  order,
}: {
  parts: readonly DraftPart[]
  account: FactoryAccount
  onDiscardRevision: () => void
  change: (index: number) => void
  binding?: Binding
  order?: Order
}) {
  useSignals()
  const [suggestion, setSuggestion] = useState<AddressSuggestion>()
  const [cloudReview, setCloudReview] = useState<CloudReview>()
  const [catalog, setCatalog] = useState<Catalog>()
  const [localError, setError] = useState<
    string | { draft: FactoryDraft; issue: Error }
  >('')
  const [attempt, reload] = useState(0)
  const app = useApp()
  const pending = account.pending.value
  const draft = account.draft.value
  // Another pane can advance this revision to Review after a successful retry.
  useEffect(() => {
    if (order?.jobId)
      setError((error) => (typeof error === 'string' ? error : ''))
  }, [order?.jobId])

  function visibleError() {
    if (typeof localError === 'string') return localError
    const { issue } = localError
    if (localError.draft === draft) return issue
    // Editing other parts doesn't invalidate a failed check of this saved model.
    if (
      draft.jobId &&
      draft.jobId === localError.draft.jobId &&
      !order &&
      issue instanceof BodyCheckError &&
      parts.some(
        (part) =>
          part.entry === issue.entry &&
          part.project.id === issue.project.id &&
          part.project.version === issue.project.version
      )
    )
      return issue
  }
  const error =
    visibleError() || (draft.order && !pending ? (draft.rejection ?? '') : '')
  const quote = cloudReview?.draft === draft ? cloudReview : undefined
  const submission = account.submission(app, draft, binding?.opening)
  const addingParts = !draft.jobId && !draft.shipping && !order

  function showStep(shipping: boolean) {
    setError('')
    return account.showDetails(draft, shipping, catalog)
  }
  const discardRevision = draft.jobId && (
    <ActionButton
      Element="button"
      type="button"
      variant="secondary"
      disabled={pending}
      onClick={onDiscardRevision}
    >
      Discard job revision
    </ActionButton>
  )
  const drawingPending = pendingDrawings(parts)
  const guidanceId = useId()
  const unchanged =
    !!draft.submittedParts &&
    !order &&
    sameRevisionParts(draft.submittedParts, parts)
  // Submitted lines have a model pin but no project listing. Read it once
  // for the entire revision without changing the model or existing drawings.
  const drawingProject =
    draft.jobId && !order
      ? parts.find((part) => !part.project.root)?.project.id
      : undefined
  const [listing, setListing] =
    useState<Awaited<ReturnType<typeof savedDrawings>>>()
  useEffect(() => {
    if (!drawingProject) return
    const controller = new AbortController()
    const signal = AbortSignal.any([account.lifetime, controller.signal])
    setListing(undefined)
    savedDrawings(account, drawingProject, signal)
      .then((result) => {
        if (!signal.aborted) setListing(result)
      })
      .catch(() => {
        if (!signal.aborted)
          setListing(
            new Error(
              'Could not load the saved PDFs. Reopen the revision to try again.'
            )
          )
      })
    return () => controller.abort()
  }, [account, drawingProject, draft.jobId])

  const sessions = app.registry.optional(projectSessionService)
  const tabs = app.registry.optional(workspaceTabsService)

  async function openCloudProject(id: string) {
    const href = projectWorkspaceHref(
      { scope: 'project', project: { kind: 'cloud', id } },
      'manufacture'
    )
    try {
      await app.registry.required(routerService).navigate(href, {
        state: newWorkspaceTabHistory,
      })
    } catch {
      setError('The project is saved. Find it in your Zoo Cloud library.')
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    setError('')
    account
      .catalog(controller.signal, !draft.jobId)
      .then((result) => {
        if (controller.signal.aborted) return
        if (!result.materials.length || !result.finishes.length)
          setError(
            'Zoo Manufacturing has no available material or finish options.'
          )
        else setCatalog(result)
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError(
            'Could not load Zoo Manufacturing options. Check your connection.'
          )
      })
    return () => controller.abort()
  }, [account, attempt, draft.jobId])

  async function run(action: ReturnType<Submission['confirm' | 'review']>) {
    setError('')
    const result = await action
    if (!result) return
    if (isErr(result)) {
      const latest = account.draft.peek()
      if (!latest.order || latest.rejection !== result)
        setError({ draft: latest, issue: result })
      return
    }
    if ('suggested' in result) {
      setSuggestion(result)
      return
    }
    if ('openCopy' in result) {
      try {
        await tabs?.selectProject({ remoteProjectId: result.openCopy })
      } catch {
        toast.error(
          'The quote was requested. Open the cloud project from the job receipt.'
        )
      }
    } else setCloudReview(result)
  }

  const destination = order?.parts[0].project
  const targetId = destination?.destinationLibrary ? destination.id : undefined
  const pinned = !!order?.jobId
  const preparedProjectIsOpen = () => {
    const session = sessions?.currentSession.value
    return (
      session &&
      !session.signal.aborted &&
      session.project.value.storage?.projectId === targetId
    )
  }
  const needsOpen = !!targetId && !preparedProjectIsOpen() && !draft.copiedFrom

  return (
    <div className={styles.sections}>
      {!catalog &&
        (error ? (
          <ActionButton
            Element="button"
            type="button"
            variant="secondary"
            onClick={() => reload(attempt + 1)}
          >
            Reload options
          </ActionButton>
        ) : (
          <p role="status">Loading Zoo Manufacturing options…</p>
        ))}
      {addingParts && catalog && (
        <PartsStep
          account={account}
          binding={binding}
          catalog={catalog}
          onNext={() => showStep(true)}
        />
      )}
      {!order && !addingParts && (
        <form
          className={styles.detailsForm}
          onSubmit={(event) => {
            event.preventDefault()
            if (!catalog || unchanged) return
            void run(submission.review(catalog))
          }}
        >
          <fieldset className={styles.formFields} disabled={pending}>
            {drawingProject && isErr(listing) && (
              <p role="status">{listing.message}</p>
            )}
            {draft.jobId &&
              parts.map((part, index) => (
                <section className={styles.stack} key={part.entry}>
                  <SelectedPart
                    part={part}
                    title={
                      parts.length === 1
                        ? 'Selected part'
                        : 'Part ' + (index + 1)
                    }
                  />
                  <div className={styles.partActions}>
                    <ActionButton
                      Element="button"
                      type="button"
                      variant="secondary"
                      className={styles.changePart}
                      onClick={() => change(index)}
                    >
                      <CustomIcon name="arrowLeft" aria-hidden />
                      <span className="text-balance">
                        Change part in step 1
                      </span>
                    </ActionButton>
                    {parts.length > 1 && (
                      <ActionButton
                        Element="button"
                        type="button"
                        variant="ghost"
                        size="sm"
                        iconOnly
                        aria-label={`Remove ${part.entry}`}
                        title="Remove from this job"
                        onClick={() => account.removePart(draft, part)}
                      >
                        <CustomIcon name="trash" aria-hidden />
                      </ActionButton>
                    )}
                  </div>
                  {catalog && (
                    <>
                      <h3 className={styles.caption}>Specifications</h3>
                      <div className={styles.specifications}>
                        <Specifications
                          catalog={catalog}
                          fields={partFields(part)}
                          onChange={(specs) =>
                            account.revisePart(draft, part, { specs })
                          }
                        />
                      </div>
                    </>
                  )}
                  <Drawings
                    part={part}
                    project={
                      !part.project.root &&
                      listing &&
                      !isErr(listing) &&
                      listing.id === part.project.id
                        ? listing
                        : part.project
                    }
                    update={(drawings) =>
                      account.revisePart(draft, part, { drawings })
                    }
                  />
                </section>
              ))}
            {draft.jobId && parts.length < 100 && (
              <ActionButton
                Element="button"
                type="button"
                variant="secondary"
                className="self-start"
                onClick={() => change(parts.length)}
              >
                Add part
              </ActionButton>
            )}
            {catalog && !draft.jobId && (
              <DeliveryFields catalog={catalog} account={account} />
            )}
            {draft.jobId && (
              <p className="m-0 text-xs text-2">
                Each part must have one solid body. Hidden solids count.
              </p>
            )}
          </fieldset>
          {unchanged && (
            <div
              id={guidanceId}
              role="status"
              className="rounded-md border border-primary bg-primary/15 p-3 text-sm text-default"
            >
              <strong className="mb-1 block font-semibold">
                Make a change to review this revision.
              </strong>
              Edit a part’s specifications or drawings. To update a model, click{' '}
              <strong>Change part</strong>, select the saved KCL file in{' '}
              <strong>Project Files</strong>, then click{' '}
              <strong>Use this model</strong>.
            </div>
          )}
          {(catalog || draft.jobId) && (
            <div className={draft.jobId ? styles.actions : styles.stepActions}>
              {discardRevision}
              {!draft.jobId && (
                <ActionButton
                  Element="button"
                  type="button"
                  variant="secondary"
                  disabled={pending}
                  onClick={() => showStep(false)}
                >
                  Back
                </ActionButton>
              )}
              <ActionButton
                Element="button"
                type="submit"
                variant="primary"
                aria-label={
                  !draft.jobId && !pending ? 'Next: Review' : undefined
                }
                aria-describedby={unchanged ? guidanceId : undefined}
                disabled={!catalog || pending || drawingPending || unchanged}
              >
                {pending
                  ? draft.jobId
                    ? 'Preparing…'
                    : 'Verifying address…'
                  : draft.jobId
                    ? 'Review job'
                    : 'Next'}
              </ActionButton>
            </div>
          )}
        </form>
      )}
      {order && (
        <>
          {!order.jobId && (
            <div className={styles.partHeader}>
              <h3 className={styles.caption}>Parts</h3>
              <ActionButton
                Element="button"
                type="button"
                variant="secondary"
                size="sm"
                disabled={pending}
                onClick={() => showStep(false)}
              >
                Edit part details
              </ActionButton>
            </div>
          )}
          {order.parts.map((part, index) => (
            <section className={styles.stack} key={part.entry}>
              <SelectedPart
                part={part}
                pinned={pinned}
                helpers={pinned ? order.helpers?.get(part.entry) : undefined}
                title={
                  order.parts.length === 1
                    ? 'Selected part'
                    : 'Part ' + (index + 1)
                }
              />
              <dl className={styles.review}>
                <dt>Material</dt>
                <dd>{part.specs.material}</dd>
                <dt>Finish</dt>
                <dd>{part.specs.finish}</dd>
                <dt>Quantity</dt>
                <dd>{part.specs.quantity}</dd>
                {part.specs.notes && (
                  <>
                    <dt>Notes</dt>
                    <dd>{part.specs.notes}</dd>
                  </>
                )}
                {!!part.drawings?.length && (
                  <>
                    <dt>Supporting PDFs</dt>
                    <dd>
                      <ul className="m-0 list-none space-y-1 p-0">
                        {part.drawings.map((file) => (
                          <li key={JSON.stringify([file.path, file.version])}>
                            {file.path}
                            {pinned && file.version && (
                              <span className="block text-xs text-2">
                                Saved version {file.version}
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                    </dd>
                  </>
                )}
              </dl>
            </section>
          ))}
          {!order.jobId && (
            <div className={styles.partHeader}>
              <h3 className={styles.caption}>US delivery</h3>
              <ActionButton
                Element="button"
                type="button"
                variant="secondary"
                size="sm"
                disabled={pending}
                onClick={() => showStep(true)}
              >
                Edit shipping details
              </ActionButton>
            </div>
          )}
          <dl className={styles.review}>
            <dt>Account</dt>
            <dd>{account.owner}</dd>
            {order.delivery && (
              <>
                <dt>Delivery</dt>
                <dd>{addressLabel(order.delivery)}</dd>
                <dt>Shipping</dt>
                <dd>{order.expedited ? 'Expedited' : 'Standard'}</dd>
              </>
            )}
            {destination?.destinationLibrary && (
              <>
                <dt>Library</dt>
                <dd>{destination.destinationLibrary}</dd>
              </>
            )}
          </dl>
          <p className="m-0 text-xs text-2">
            {order.jobId
              ? 'Submitting this revision invalidates existing quotes. Your delivery details stay the same.'
              : needsOpen
                ? 'Open the cloud project to finish submitting your job.'
                : 'Zoo Manufacturing will use the latest saved version of your project when you submit.'}
          </p>
          <div className={order.jobId ? styles.actions : styles.stepActions}>
            {discardRevision}
            <ActionButton
              Element="button"
              type="button"
              variant="secondary"
              disabled={pending}
              onClick={() => showStep(!order.jobId)}
            >
              {order.jobId ? 'Edit details' : 'Back'}
            </ActionButton>
            <ActionButton
              Element="button"
              type="button"
              variant="primary"
              aria-live="polite"
              disabled={pending || drawingPending}
              onClick={() => {
                if (targetId && needsOpen) {
                  void openCloudProject(targetId)
                  return
                }
                void run(submission.confirm())
              }}
            >
              {pending ? (
                <>
                  <Spinner className="size-4 shrink-0" aria-hidden="true" />
                  {!order.jobId && needsCloudLibrary(order.parts[0])
                    ? 'Preparing request…'
                    : 'Submitting…'}
                </>
              ) : needsOpen ? (
                'Open cloud project'
              ) : order.jobId ? (
                'Submit revision'
              ) : (
                'Confirm and submit'
              )}
            </ActionButton>
          </div>
        </>
      )}
      {suggestion?.draft === draft && (
        <AddressConfirmation suggestion={suggestion} />
      )}
      {quote ? (
        <CloudQuoteDialog
          owner={account.owner}
          org={account.org}
          moving={!('files' in quote.choice)}
          fileCount={quote.fileCount}
          libraries={quote.choice.libraries}
          pending={pending}
          error={isErr(error) ? error.message : error}
          onCancel={() => {
            if (account.pending.peek()) return
            setError('')
            setCloudReview(undefined)
          }}
          onConfirm={(libraryId) =>
            void run(submission.approve(quote, libraryId))
          }
        />
      ) : (
        error &&
        (draft.shipping && catalog ? (
          <div
            role="alert"
            tabIndex={-1}
            ref={(element) => {
              element?.focus()
            }}
          >
            {isErr(error) ? error.message : error}
          </div>
        ) : (
          <ModelError issue={error} />
        ))
      )}
    </div>
  )
}

function PartFile({ name, size }: { name: string; size?: number }) {
  return (
    <div className={styles.file}>
      <CustomIcon name="model" className="size-5 shrink-0 text-2" aria-hidden />
      <span className="min-w-0 flex-1">{name}</span>
      {size !== undefined && (
        <span className={styles.fileSize}>{size.toLocaleString()} bytes</span>
      )}
    </div>
  )
}

function SelectedPart({
  part,
  title,
  helpers,
  pinned = true,
}: {
  pinned?: boolean
  part: Part
  title: string
  helpers?: ModelFile[]
}) {
  const model = part.files[0]
  return (
    <>
      <div className={styles.selectedPart}>
        <div className={styles.partHeader}>
          <h3 className={styles.caption}>{title}</h3>
          {pinned && (
            <span className="flex items-center gap-1 text-xs text-2">
              <CustomIcon name="lockClosed" className="size-4" aria-hidden />
              Read-only
            </span>
          )}
        </div>
        <PartFile
          name={part.entry}
          size={pinned ? (model?.data.size ?? part.project.size) : undefined}
        />
        <span className="text-xs text-2">
          {part.source} ·{' '}
          {part.project.transferToOrgId
            ? 'Personal Cloud'
            : part.project.id
              ? 'Zoo Cloud'
              : 'Local'}
        </span>
        {pinned && part.project.version && (
          <span className="text-xs text-2">
            Saved version {part.project.version}
          </span>
        )}
      </div>
      {!!helpers?.length && (
        <div className={styles.selectedPart}>
          <h3 className={styles.caption}>Included files</h3>
          <p className="m-0 text-xs text-2">
            These files support the model and won’t be quoted separately.
          </p>
          <ul
            className="m-0 list-none space-y-1 p-0"
            aria-label={'Dependencies of ' + part.entry}
          >
            {helpers.map(({ path, size }) => (
              <li key={path}>
                <PartFile name={path} size={size} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  )
}

function Drawings({
  part,
  project,
  update,
}: {
  part: Part
  project: Pick<Part['project'], 'pdfs' | 'version'>
  update: (files: Drawing[]) => void
}) {
  const drawings = part.drawings ?? []
  const options = project.pdfs.filter(
    (path) =>
      !drawings.some(
        (drawing) =>
          drawing.path === path && drawing.version === project.version
      )
  )
  function add(file: Drawing) {
    const existing = drawings.find((drawing) => drawing.path === file.path)
    if (!existing) {
      update([...drawings, file])
      return
    }
    if (
      window.confirm(
        `Replace the attached ${file.path} with the version from this project save?`
      )
    ) {
      update(drawings.map((item) => (item === existing ? file : item)))
    }
  }
  return (
    <>
      {drawings.map((file) => (
        <div
          className={styles.stack}
          key={JSON.stringify([file.path, file.version])}
        >
          <div className={styles.partHeader}>
            <span>
              {file.path}
              {file.version && (
                <span className="block text-xs text-2">
                  Saved version {file.version}
                </span>
              )}
            </span>
            {!file.pending && (
              <ActionButton
                Element="button"
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => update(drawings.filter((item) => item !== file))}
              >
                Remove PDF
              </ActionButton>
            )}
          </div>
          {file.pending && (
            <DrawingDecision
              options={options.filter(
                (path) =>
                  !drawings.some(
                    (other) => other !== file && other.path === path
                  )
              )}
              version={project.version}
              file={file}
              decide={(replacement) =>
                update(
                  drawings.flatMap((item) =>
                    item !== file ? [item] : replacement ? [replacement] : []
                  )
                )
              }
            />
          )}
        </div>
      ))}
      {options.length > 0 && !drawings.some((file) => file.pending) && (
        <DrawingPicker
          options={options}
          version={project.version}
          onPick={add}
        />
      )}
    </>
  )
}

// Only revisions can carry a drawing from a previous version.
type DrawingOptions = { options: string[]; version?: string }

function DrawingPicker({
  options,
  version,
  onPick,
  replace,
}: DrawingOptions & {
  onPick: (file: Drawing) => void
  replace?: boolean
}) {
  if (!options.length) return <span>No other PDFs in this saved version.</span>
  return (
    <label>
      {replace ? 'Replacement PDF' : 'Supporting PDF'}
      <select
        value=""
        onChange={(event) => {
          const path = event.currentTarget.value
          if (options.includes(path)) onPick({ path, version })
        }}
      >
        <option value="">
          {replace ? 'Choose a saved PDF' : 'Choose a PDF'}
        </option>
        {options.map((path) => (
          <option key={path} value={path}>
            {path}
          </option>
        ))}
      </select>
    </label>
  )
}

function DrawingDecision({
  file,
  decide,
  ...options
}: DrawingOptions & {
  file: Drawing
  decide: (file?: Drawing) => void
}) {
  const [replace, choose] = useState(false)
  return (
    <section className={styles.stack}>
      <strong>Model changed. Does this drawing still apply?</strong>
      <div className={styles.actions}>
        <ActionButton
          Element="button"
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => decide({ ...file, pending: false })}
        >
          Keep
        </ActionButton>
        <ActionButton
          Element="button"
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => choose(!replace)}
        >
          Replace
        </ActionButton>
        <ActionButton
          Element="button"
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => decide()}
        >
          Remove
        </ActionButton>
      </div>
      {replace && <DrawingPicker {...options} replace onPick={decide} />}
    </section>
  )
}
