import { useSignals } from '@preact/signals-react/runtime'
import { ActionButton } from '@src/components/ActionButton'
import { Spinner } from '@src/components/Spinner'
import { CustomIcon } from '@src/components/CustomIcon'
import { useApp } from '@src/lib/boot'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import type {
  FactoryAccount,
  FactoryDraft,
} from '@src/lib/manufacturing/account'
import {
  AddressRejectedError,
  type Catalog,
  type Delivery,
  deliveryFieldError,
  type Order,
} from '@src/lib/manufacturing/api'
import {
  AddressConfirmation,
  MailingAddress,
} from '@src/lib/manufacturing/AddressConfirmation'
import { CloudQuoteDialog } from '@src/lib/manufacturing/CloudQuoteDialog'
import {
  isPending,
  pendingPartsOf,
  type DeliveryField,
  type DraftPart,
  currentModelEdit,
  defaultRevision,
  shippingRevision,
  hasPartEdits,
  pendingDrawings,
  sameRevisionParts,
} from '@src/lib/manufacturing/draft'
import type { Binding } from '@src/lib/manufacturing/PartPicker'
import {
  PartRevisionCard,
  RemovedParts,
  RevisionFields,
} from '@src/lib/manufacturing/PartRevisionCard'
import { PartsStep } from '@src/lib/manufacturing/PartsStep'
import { ModelError } from '@src/lib/manufacturing/Portal'
import {
  type Drawing,
  type ModelFile,
  BodyCheckError,
  needsCloudLibrary,
  type Part,
} from '@src/lib/manufacturing/part'
import {
  cloudProjectLabel,
  partFromListing,
  savedDrawings,
} from '@src/lib/manufacturing/project'
import { changedModels } from '@src/lib/manufacturing/modelChange'
import { checkBodies } from '@src/lib/manufacturing/bodyCheck'
import { ShippingState } from '@src/lib/manufacturing/ShippingState'
import type {
  AddressSuggestion,
  CloudReview,
  Submission,
} from '@src/lib/manufacturing/submission'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { isErr } from '@src/lib/trap'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { projectWorkspaceHref } from '@src/lib/workspaces/tabs'
import { navigateManufacture } from '@src/lib/manufacturing/openWorkspace'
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
  const selected =
    revision &&
    catalog.addresses.find((address) => address.revision_id === revision)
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
      {!revision && account.org && (
        <p className={styles.status}>
          This address is for this job only. Ask an organization admin to save
          it for future jobs.
        </p>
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
      {selected && (
        <div className="rounded-md bg-2 p-3 text-sm">
          <MailingAddress postal={selected.postal} contact={selected.contact} />
        </div>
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
      {!revision && !account.org && (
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
      )}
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

function QuoteProject({
  account,
  binding,
  part,
}: {
  account: FactoryAccount
  binding?: Binding
  part?: Part
}) {
  useSignals()
  const { registry } = useApp()
  const bound = binding?.opening.project.value
  const id = part ? part.project.id : bound?.storage?.projectId
  const cloud = id
    ? registry
        .optional(cloudStorageService)
        ?.projects.value.find((project) => project.id === id)
    : undefined
  // A previously submitted part carries the job ID as its source and no local root.
  const title = part?.project.root
    ? part.source
    : (bound?.storage?.projectId === id ? bound?.metadata.title : undefined) ||
      (id && cloudProjectLabel(id, cloud?.title))
  if (!title || (!part && bound?.version)) return null
  let location = 'Local'
  if (id) {
    if (part)
      location =
        part.project.transferToOrgId || !account.org
          ? 'Personal Cloud'
          : 'Zoo Cloud · ' + account.owner
    else if (cloud?.access?.scope === 'personal') location = 'Personal Cloud'
    else if (account.orgId && cloud?.access?.organization_id === account.orgId)
      location = 'Zoo Cloud · ' + account.owner
    else location = 'Zoo Cloud'
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 [overflow-wrap:anywhere]">
      <h3 className="m-0 min-w-0 text-sm font-semibold">Project: {title}</h3>
      <small className="flex min-w-0 items-center gap-1 text-xs text-2">
        <CustomIcon
          name={id ? 'cloud' : 'folder'}
          aria-hidden
          className="size-3.5 shrink-0"
        />
        {location}
      </small>
    </div>
  )
}

export function JobForm({
  onDiscardRevision,
  parts,
  account,
  binding,
  order,
}: {
  parts: readonly DraftPart[]
  account: FactoryAccount
  onDiscardRevision: () => void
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
  const addingParts = !draft.shipping && !order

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
  const hasCards = !!draft.parts?.some(isPending)
  const incomplete =
    hasCards ||
    draft.picking !== undefined ||
    hasPartEdits(draft) ||
    !!account.readingPart.value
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
  const { submittedParts } = draft
  const cloudRevision =
    drawingProject &&
    app.registry
      .optional(cloudStorageService)
      ?.projects.value.find((p) => p.id === drawingProject)?.revision
  const [changes, setChanges] = useState<{
    submitted: readonly DraftPart[]
    signal: AbortSignal
    entries: ReadonlySet<string>
  }>()
  useEffect(() => {
    if (!drawingProject) return
    const controller = new AbortController()
    const signal = AbortSignal.any([account.lifetime, controller.signal])
    setListing(undefined)
    setChanges(undefined)
    savedDrawings(account, drawingProject, signal)
      .then(async (result) => {
        if (signal.aborted) return
        setListing(result)
        if (!submittedParts || isErr(result)) return
        const entries = await changedModels(
          account,
          result,
          submittedParts,
          signal
        ).catch(() => undefined)
        if (entries && !signal.aborted)
          setChanges({ submitted: submittedParts, signal, entries })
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
  }, [account, drawingProject, draft.jobId, submittedParts, cloudRevision])

  function modelChange(part: DraftPart) {
    if (
      !changes ||
      changes.signal.aborted ||
      changes.submitted !== submittedParts ||
      !listing ||
      isErr(listing) ||
      listing.id !== part.project.id ||
      !changes.entries.has(part.entry) ||
      account.keptModels.has(submittedParts, part.entry, listing.version) ||
      !submittedParts.some(
        (p) =>
          p.entry === part.entry && p.project.version === part.project.version
      )
    )
      return
    const saved = partFromListing(listing, part.entry, part.project.root)
    if (isErr(saved)) return
    const { signal } = changes
    return {
      keep() {
        if (!account.canReplace(draft) || signal.aborted) return
        setError('')
        account.keptModels.keep(submittedParts, part.entry, listing.version)
      },
      async update() {
        if (
          !account.canReplace(draft) ||
          draft.editing?.model !== part ||
          signal.aborted
        )
          return
        const release = () => {
          if (account.readingPart.peek() === signal)
            account.readingPart.value = undefined
        }
        setError('')
        account.readingPart.value = signal
        signal.addEventListener('abort', release, { once: true })
        try {
          const result = await checkBodies(
            app,
            account.clientFor(signal),
            [saved],
            signal
          )
          const latest = account.draft.peek()
          if (signal.aborted || !currentModelEdit(latest, draft)) return
          const issue = isErr(result)
            ? result
            : account.selectModel(latest, saved)
          if (issue) setError({ draft: latest, issue })
        } finally {
          signal.removeEventListener('abort', release)
          release()
        }
      },
    }
  }

  const sessions = app.registry.optional(projectSessionService)
  const tabs = app.registry.optional(workspaceTabsService)

  async function openCloudProject(id: string) {
    const href = projectWorkspaceHref(
      { scope: 'project', project: { kind: 'cloud', id } },
      'manufacture'
    )
    await navigateManufacture(app.registry, { href, show: 'copy' }, () =>
      setError('The project is saved. Find it in your Zoo Cloud library.')
    )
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

  const revisionFooter = (checkPending: () => boolean) =>
    draft.jobId &&
    catalog && (
      <>
        {drawingProject && isErr(listing) && (
          <p role="status">{listing.message}</p>
        )}
        <p className="m-0 text-xs text-2">
          Each part must have one solid body. Hidden solids count.
        </p>
        {unchanged && !incomplete && (
          <p id={guidanceId} role="status" className="m-0 text-xs text-2">
            Make a change to review this revision.
          </p>
        )}
        <div className={styles.actions}>
          {discardRevision}
          <ActionButton
            Element="button"
            type="button"
            variant="primary"
            aria-describedby={unchanged && !incomplete ? guidanceId : undefined}
            disabled={
              pending ||
              drawingPending ||
              (!hasCards && (unchanged || incomplete)) ||
              !!pendingPartsOf(draft).some((card) => card.reading)
            }
            onClick={() => {
              if (checkPending()) void run(submission.review(catalog))
            }}
          >
            {pending ? 'Preparing…' : 'Update job for review'}
          </ActionButton>
        </div>
      </>
    )

  return (
    <div className={styles.sections}>
      <QuoteProject
        account={account}
        binding={binding}
        part={parts[0] ?? pendingPartsOf(draft).find((card) => card.part)?.part}
      />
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
      {addingParts && !catalog && discardRevision}
      {addingParts && catalog && (
        <PartsStep
          account={account}
          binding={binding}
          catalog={catalog}
          onNext={() => showStep(true)}
          revision={
            draft.jobId
              ? {
                  modelChange,
                  renderDrawings: (part, update) => (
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
                      update={update}
                    />
                  ),
                  footer: revisionFooter,
                }
              : undefined
          }
        />
      )}
      {draft.shipping && catalog && (
        <form
          className={styles.detailsForm}
          onSubmit={(event) => {
            event.preventDefault()
            void run(submission.review(catalog))
          }}
        >
          <fieldset className={styles.formFields} disabled={pending}>
            <DeliveryFields catalog={catalog} account={account} />
          </fieldset>
          {error && (
            <div
              role="alert"
              tabIndex={-1}
              className={
                error instanceof AddressRejectedError
                  ? `${styles.submissionWarning} grid gap-1 border border-warn-70 dark:border-warn-80`
                  : undefined
              }
              ref={(element) => {
                element?.focus()
              }}
            >
              {error instanceof AddressRejectedError && (
                <strong className="flex items-center gap-1.5 text-warn-70 dark:text-warn-20">
                  <CustomIcon
                    name="triangleExclamation"
                    className="size-4 shrink-0"
                    aria-hidden
                  />
                  Check your shipping address
                </strong>
              )}
              {isErr(error) ? error.message : error}
            </div>
          )}
          <div className={styles.stepActions}>
            <ActionButton
              Element="button"
              type="button"
              variant="secondary"
              disabled={pending}
              onClick={() => showStep(false)}
            >
              Back
            </ActionButton>
            <ActionButton
              Element="button"
              type="submit"
              variant="primary"
              aria-label={!pending ? 'Next: Review' : undefined}
              disabled={pending || drawingPending}
            >
              {pending ? 'Verifying address…' : 'Next'}
            </ActionButton>
          </div>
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
          <RemovedParts parts={order.parts} previous={draft.submittedParts} />
          {order.parts.map((part, index) => (
            <PartRevisionCard
              key={part.entry}
              part={part}
              previous={draft.submittedParts}
            >
              <section className={styles.stack}>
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
                  <RevisionFields part={part} previous={draft.submittedParts} />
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
            </PartRevisionCard>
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
                <dd>
                  <MailingAddress
                    postal={order.delivery.postal}
                    contact={order.delivery.contact}
                  />
                </dd>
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
              {order.jobId ? 'Edit part details' : 'Back'}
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
          projectName={quote.order.parts[0].source}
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
        error && !(draft.shipping && catalog) && <ModelError issue={error} />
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
