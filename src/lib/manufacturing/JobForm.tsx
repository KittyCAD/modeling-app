import { useSignals } from '@preact/signals-react/runtime'
import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import { useApp } from '@src/lib/boot'
import type { FactoryAccount } from '@src/lib/manufacturing/account'
import type { Catalog, Delivery, Order } from '@src/lib/manufacturing/api'
import { CloudQuoteDialog } from '@src/lib/manufacturing/CloudQuoteDialog'
import type { Binding } from '@src/lib/manufacturing/PartPicker'
import { PartsStep } from '@src/lib/manufacturing/PartsStep'
import { ModelError } from '@src/lib/manufacturing/Portal'
import {
  type Drawing,
  type ModelFile,
  type Part,
} from '@src/lib/manufacturing/part'
import { Specifications } from '@src/lib/manufacturing/Specifications'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { isErr } from '@src/lib/trap'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import type { CloudReview, Submission } from './submission'
import {
  newWorkspaceTabHistory,
  projectWorkspaceHref,
} from '@src/lib/workspaces/tabs'
import { routerService } from '@src/registry/contracts/router'
import { type ChangeEvent, useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import {
  type DeliveryField,
  type DraftPart,
  defaultRevision,
  type PartFields,
} from './draft'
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

// The same draft can be visible in more than one Area.
function deliveryFields(account: FactoryAccount) {
  const values = account.draft.value.delivery
  function input(name: DeliveryField, fallback = '') {
    return {
      name,
      value: values?.[name] ?? fallback,
      onChange(
        event: ChangeEvent<
          HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
        >
      ) {
        const field = event.currentTarget
        const value =
          field instanceof HTMLInputElement && field.type === 'checkbox'
            ? field.checked
              ? 'on'
              : ''
            : field.value
        if (account.pending.peek()) return
        const draft = account.draft.peek()
        account.draft.value = {
          ...draft,
          delivery: { ...draft.delivery, [name]: value },
        }
      },
    }
  }
  return input
}

interface DetailProps {
  catalog: Catalog
  input: ReturnType<typeof deliveryFields>
}

function DeliveryFields({ catalog, input }: DetailProps) {
  const revision = input('revision', defaultRevision(catalog))
  const expedited = input('expedited')
  return (
    <section className={styles.stack}>
      <h3 className={styles.caption}>US delivery</h3>
      {catalog.addresses.length > 0 && (
        <label>
          Shipping address
          <select {...revision}>
            <option value="">Use a one-time address</option>
            {catalog.addresses.map((address) => (
              <option key={address.revision_id} value={address.revision_id}>
                {addressLabel(address)}
              </option>
            ))}
          </select>
        </label>
      )}
      {!revision.value && (
        <div className={styles.fields}>
          <label>
            Recipient
            <input
              {...input('recipient')}
              autoComplete="shipping name"
              required
            />
          </label>
          <label>
            Phone
            <input
              {...input('phone')}
              type="tel"
              autoComplete="shipping tel"
              required
            />
          </label>
          <label className="col-span-full">
            Company (optional)
            <input {...input('company')} autoComplete="shipping organization" />
          </label>
          <label>
            Street address
            <input
              {...input('street1')}
              autoComplete="shipping address-line1"
              required
            />
          </label>
          <label>
            Unit (optional)
            <input
              {...input('street2')}
              autoComplete="shipping address-line2"
            />
          </label>
          <label>
            City
            <input
              {...input('city')}
              autoComplete="shipping address-level2"
              required
            />
          </label>
          <div className={styles.stateZip}>
            <label>
              State
              <input
                {...input('state')}
                required
                autoComplete="shipping address-level1"
                maxLength={2}
                placeholder="CA"
                pattern="[A-Za-z]{2}"
              />
            </label>
            <label>
              ZIP
              <input
                {...input('zip')}
                required
                autoComplete="shipping postal-code"
                pattern="[0-9]{5}(-[0-9]{4})?"
              />
            </label>
          </div>
        </div>
      )}
      <label className={styles.check}>
        <input
          {...expedited}
          type="checkbox"
          checked={expedited.value === 'on'}
        />
        Request expedited shipping
      </label>
    </section>
  )
}

export function JobForm({
  parts,
  account,
  change,
  binding,
  order,
}: {
  parts: DraftPart[]
  account: FactoryAccount
  change: (index: number) => void
  binding?: Binding
  order?: Order
}) {
  useSignals()
  const [cloudReview, setCloudReview] = useState<CloudReview>()
  const [catalog, setCatalog] = useState<Catalog>()
  const [error, setError] = useState<string | Error>('')
  const [attempt, reload] = useState(0)
  const app = useApp()
  const pending = account.pending.value
  const draft = account.draft.value
  const quote = cloudReview?.draft === draft ? cloudReview : undefined
  const submission = account.submission(app, draft, binding?.opening)
  const addingParts = !draft.jobId && !draft.shipping && !order

  function showStep(shipping: boolean) {
    if (
      account.lifetime.aborted ||
      account.draft.peek() !== draft ||
      account.pending.peek()
    )
      return
    if (shipping && (!parts.length || draft.candidate)) return
    setError('')
    account.draft.value = {
      ...draft,
      editing: undefined,
      order: undefined,
      shipping,
    }
  }
  const drawingPending = parts.some((part) =>
    part.drawings?.some((file) => file.pending)
  )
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

  function updateParts(next: DraftPart[]) {
    if (account.draft.peek() !== draft || account.pending.peek()) return
    account.draft.value = { ...draft, parts: next }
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

  async function run(action: ReturnType<Submission['confirm']>) {
    setError('')
    const result = await action
    if (!result) return
    if (isErr(result)) {
      setError(result)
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

  const destination = order?.lines[0].part.project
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
            if (!catalog) return
            void run(submission.review(catalog))
          }}
        >
          <fieldset className={styles.formFields} disabled={pending}>
            {draft.jobId &&
              parts.map((part, index) => {
                const input = (name: keyof PartFields) => ({
                  name,
                  value: part.specs[name],
                  onChange: (
                    event: ChangeEvent<
                      HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
                    >
                  ) => {
                    const value = event.currentTarget.value
                    updateParts(
                      parts.map((item) =>
                        item === part
                          ? { ...item, specs: { ...part.specs, [name]: value } }
                          : item
                      )
                    )
                  },
                })
                return (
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
                          onClick={() =>
                            updateParts(parts.filter((item) => item !== part))
                          }
                        >
                          Remove part
                        </ActionButton>
                      )}
                    </div>
                    {catalog && (
                      <>
                        <h3 className={styles.caption}>Specifications</h3>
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
                      </>
                    )}
                    <Drawings
                      part={part}
                      revision={!!draft.jobId}
                      update={(drawings) =>
                        updateParts(
                          parts.map((item) =>
                            item === part ? { ...item, drawings } : item
                          )
                        )
                      }
                    />
                  </section>
                )
              })}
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
              <DeliveryFields
                catalog={catalog}
                input={deliveryFields(account)}
              />
            )}
            {draft.jobId && (
              <p className="m-0 text-xs text-2">
                Each part must have one solid body. Hidden solids count.
              </p>
            )}
          </fieldset>
          {catalog && (
            <div className={draft.jobId ? styles.actions : styles.stepActions}>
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
                disabled={pending || drawingPending}
              >
                {pending ? 'Preparing…' : draft.jobId ? 'Review job' : 'Next'}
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
                variant="ghost"
                size="sm"
                disabled={pending}
                onClick={() => showStep(false)}
              >
                Edit parts
              </ActionButton>
            </div>
          )}
          {order.lines.map(
            ({ part, material, finish, quantity, notes }, index) => (
              <section className={styles.stack} key={part.entry}>
                <SelectedPart
                  part={part}
                  pinned={pinned}
                  helpers={pinned ? order.helpers?.get(part.entry) : undefined}
                  title={
                    order.lines.length === 1
                      ? 'Selected part'
                      : 'Part ' + (index + 1)
                  }
                />
                <dl className={styles.review}>
                  <dt>Material</dt>
                  <dd>{material}</dd>
                  <dt>Finish</dt>
                  <dd>{finish}</dd>
                  <dt>Quantity</dt>
                  <dd>{quantity}</dd>
                  {notes && (
                    <>
                      <dt>Notes</dt>
                      <dd>{notes}</dd>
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
            )
          )}
          {!order.jobId && (
            <div className={styles.partHeader}>
              <h3 className={styles.caption}>US delivery</h3>
              <ActionButton
                Element="button"
                type="button"
                variant="ghost"
                size="sm"
                disabled={pending}
                onClick={() => showStep(true)}
              >
                Edit shipping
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
            <ActionButton
              Element="button"
              type="button"
              variant="secondary"
              disabled={pending}
              onClick={() => {
                if (!order.jobId) return showStep(true)
                setError('')
                showStep(false)
              }}
            >
              {order.jobId ? 'Edit details' : 'Back'}
            </ActionButton>
            <ActionButton
              Element="button"
              type="button"
              variant="primary"
              disabled={pending || drawingPending}
              onClick={() => {
                if (targetId && needsOpen) {
                  void openCloudProject(targetId)
                  return
                }
                void run(submission.confirm())
              }}
            >
              {needsOpen
                ? 'Open cloud project'
                : pending
                  ? 'Submitting…'
                  : order.jobId
                    ? 'Submit revision'
                    : 'Confirm and submit'}
            </ActionButton>
          </div>
        </>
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
        error && <ModelError issue={error} />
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

function availableDrawings(part: Part) {
  return part.project.pdfs.filter(
    (path) =>
      !part.drawings?.some(
        (drawing) =>
          drawing.path === path && drawing.version === part.project.version
      )
  )
}

function Drawings({
  part,
  revision,
  update,
}: {
  part: Part
  revision: boolean
  update: (files: Drawing[]) => void
}) {
  const drawings = part.drawings ?? []
  const options = availableDrawings(part)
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
              revision={revision}
              part={part}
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
        <label>
          Supporting PDF
          <select
            value=""
            onChange={(event) => {
              const path = event.currentTarget.value
              if (options.includes(path))
                update([...drawings, { path, version: part.project.version }])
            }}
          >
            <option value="">Choose a PDF</option>
            {options.map((path) => (
              <option key={path} value={path}>
                {path}
              </option>
            ))}
          </select>
        </label>
      )}
    </>
  )
}

function DrawingDecision({
  revision,
  part,
  file,
  decide,
}: {
  part: Part
  file: Drawing
  revision: boolean
  decide: (file?: Drawing) => void
}) {
  const [replace, choose] = useState(false)
  const choices = availableDrawings(part)
  const canKeep = revision || file.version === part.project.version
  return (
    <section className={styles.stack}>
      <strong>
        {canKeep
          ? 'Model changed. Does this drawing still apply?'
          : 'Choose a PDF from the new saved version or remove the drawing.'}
      </strong>
      <div className={styles.actions}>
        {canKeep && (
          <ActionButton
            Element="button"
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => decide({ ...file, pending: false })}
          >
            Keep
          </ActionButton>
        )}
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
      {replace &&
        (choices.length ? (
          <label>
            Replacement PDF
            <select
              value=""
              onChange={(e) => {
                const path = e.currentTarget.value
                if (choices.includes(path))
                  decide({ path, version: part.project.version })
              }}
            >
              <option value="">Choose a saved PDF</option>
              {choices.map((path) => (
                <option key={path} value={path}>
                  {path}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <span>No other PDFs in this saved version.</span>
        ))}
    </section>
  )
}
