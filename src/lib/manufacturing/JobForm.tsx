import { useSignals } from '@preact/signals-react/runtime'
import { useEffect, useState, type ChangeEvent } from 'react'
import type { FactoryAccount } from '@src/lib/manufacturing/account'
import {
  completeAddress,
  type Catalog,
  type Delivery,
  type FactoryOptions,
  type Order,
  type Outcome,
} from '@src/lib/manufacturing/api'
import type { Part } from '@src/lib/manufacturing/part'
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
function draftFields(account: FactoryAccount) {
  const values = account.draft.value.fields
  function input(name: string, fallback = '') {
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
        const draft = account.draft.peek()
        account.draft.value = {
          ...draft,
          fields: { ...draft.fields, [name]: value },
        }
      },
    }
  }
  return input
}

interface DetailProps {
  catalog: Catalog
  input: ReturnType<typeof draftFields>
}

function DeliveryFields({ catalog, input }: DetailProps) {
  const revision = input(
    'revision',
    catalog.addresses.find((item) => item.is_default_shipping)?.revision_id ??
      ''
  )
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
          <div className={styles.fields}>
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

export function Specifications({
  catalog,
  input,
  optional = false,
}: {
  catalog: FactoryOptions
  input: DetailProps['input']
  optional?: boolean
}) {
  return (
    <>
      <label>
        Material
        <select required={!optional} {...input('material')}>
          <option disabled={!optional} value="">
            {optional ? 'Choose…' : 'Select material'}
          </option>
          {catalog.materials.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </label>
      <label>
        Finish
        <select required={!optional} {...input('finish')}>
          <option disabled={!optional} value="">
            {optional ? 'Choose…' : 'Select finish'}
          </option>
          {catalog.finishes.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </label>
      <label>
        Quantity
        <input
          required
          type="number"
          min={1}
          step={1}
          {...input('quantity', '1')}
        />
      </label>
    </>
  )
}

function Details({ catalog, input }: DetailProps) {
  return (
    <>
      <section className={styles.stack}>
        <h3 className={styles.caption}>Specifications</h3>
        <div className={styles.fields}>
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
      </section>
      <DeliveryFields catalog={catalog} input={input} />
    </>
  )
}

function reviewOrder(
  part: Part,
  catalog: Catalog,
  form: FormData
): Order | Error {
  const field = (key: string) => String(form.get(key) ?? '').trim()
  const revision = field('revision')
  const delivery = revision
    ? catalog.addresses.find((item) => item.revision_id === revision)
    : {
        contact: {
          recipient: field('recipient'),
          phone: field('phone'),
          company: field('company'),
        },
        postal: {
          street1: field('street1'),
          street2: field('street2'),
          city: field('city'),
          state: field('state').toUpperCase(),
          zip: field('zip'),
          country: 'US',
        },
      }
  if (!delivery || !completeAddress(delivery))
    return new Error('Enter the delivery address, recipient and phone number.')
  const quantity = Number(field('quantity'))
  if (!Number.isSafeInteger(quantity) || quantity < 1)
    return new Error('Quantity must be a positive whole number.')
  const material = field('material')
  const finish = field('finish')
  if (
    !catalog.materials.includes(material) ||
    !catalog.finishes.includes(finish)
  )
    return new Error('Select a material and finish from the Factory catalog.')
  return {
    part,
    delivery,
    material,
    finish,
    quantity,
    notes: field('notes'),
    expedited: form.has('expedited'),
  }
}

export function JobForm({
  part,
  account,
  change,
  order,
  review,
  finish,
}: {
  part: Part
  account: FactoryAccount
  change: () => void
  order?: Order
  review: (order?: Order) => void
  finish: (result: Extract<Outcome, { kind: 'submitted' }>) => void
}) {
  useSignals()
  const [catalog, setCatalog] = useState<Catalog>()
  const [error, setError] = useState('')
  const [attempt, reload] = useState(0)
  const pending = account.pending.value
  useEffect(() => {
    const controller = new AbortController()
    setError('')
    account
      .catalog(controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return
        if (!result.materials.length || !result.finishes.length)
          setError('Factory has no available material or finish options.')
        else setCatalog(result)
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError('Could not load Factory options. Check your connection.')
      })
    return () => controller.abort()
  }, [account, attempt])

  async function confirm(snapshot: Order) {
    setError('')
    const result = await account.submit(snapshot)
    if (result.kind === 'submitted') finish(result)
    if (result.kind === 'rejected') {
      // Reuse a one-time destination if only the Factory request was rejected.
      if (result.revision)
        review({
          ...snapshot,
          delivery: { ...snapshot.delivery, revision_id: result.revision },
        })
      setError(result.message)
    }
  }
  return (
    <div className={styles.sections}>
      <section className={styles.stack}>
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className={styles.caption}>{part.source}</h3>
            <span className="text-xs text-2">
              Copy captured at {part.capturedAt.toLocaleTimeString()}
            </span>
          </div>
          {!order && (
            <button
              className={styles.secondary}
              disabled={pending}
              onClick={change}
            >
              Change part
            </button>
          )}
        </div>
        {part.files.map(({ path, data }, index) => (
          <div key={path} className={styles.row}>
            <span className="min-w-0 flex-1 break-all">
              {index === 0 && path !== part.entry
                ? part.entry + ' (sent as ' + path + ')'
                : path}
            </span>
            <span className="text-xs text-2">
              {data.size.toLocaleString()} bytes
            </span>
          </div>
        ))}
      </section>
      {!catalog &&
        (error ? (
          <button
            className={styles.secondary}
            onClick={() => reload(attempt + 1)}
          >
            Reload options
          </button>
        ) : (
          <p role="status">Loading Factory options…</p>
        ))}
      {catalog && (
        <form
          hidden={!!order}
          onSubmit={(event) => {
            event.preventDefault()
            const result = reviewOrder(
              part,
              catalog,
              new FormData(event.currentTarget)
            )
            if (result instanceof Error) {
              setError(result.message)
              return
            }
            setError('')
            review(result)
          }}
        >
          <div className={styles.sections}>
            <Details catalog={catalog} input={draftFields(account)} />
            <div className={styles.actions}>
              <button
                type="submit"
                className={styles.primary}
                disabled={pending}
              >
                Review job
              </button>
            </div>
          </div>
        </form>
      )}
      {order && (
        <>
          <dl className={styles.summary}>
            <dt>Account</dt>
            <dd>{account.owner}</dd>
            <dt>Material</dt>
            <dd>{order.material}</dd>
            <dt>Finish</dt>
            <dd>{order.finish}</dd>
            <dt>Quantity</dt>
            <dd>{order.quantity}</dd>
            {order.notes && (
              <>
                <dt>Notes</dt>
                <dd>{order.notes}</dd>
              </>
            )}
            <dt>Delivery</dt>
            <dd>{addressLabel(order.delivery)}</dd>
            <dt>Shipping</dt>
            <dd>{order.expedited ? 'Expedited' : 'Standard'}</dd>
          </dl>
          <p className="m-0 text-2">
            Factory will receive a copy of the listed files and your delivery
            details for a quote. You can review the quote before placing an
            order.
          </p>
          <div className={styles.actions}>
            <button
              className={styles.secondary}
              disabled={pending}
              onClick={() => {
                setError('')
                review()
              }}
            >
              Edit details
            </button>
            <button
              className={styles.primary}
              disabled={pending}
              onClick={() => void confirm(order)}
            >
              {pending ? 'Submitting…' : 'Confirm and submit'}
            </button>
          </div>
        </>
      )}
      {error && <div role="alert">{error}</div>}
    </div>
  )
}
