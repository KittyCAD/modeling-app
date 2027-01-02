import type {
  CardDetails,
  FactoryCustomerJobDetail,
  FactoryQuoteDetail,
} from '@kittycad/lib'
import { specifications } from '@src/lib/manufacturing/account'
import { MailingAddress } from '@src/lib/manufacturing/AddressConfirmation'
import { jobTimestamp } from '@src/lib/manufacturing/JobsList'
import styles from './Factory.module.css'

const usd = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
})
export function quoteMoney(cents: number) {
  return usd.format(cents / 100)
}

export function maskedCard(card: CardDetails | undefined) {
  if (!card?.last4 || !/^\d{4}$/.test(card.last4)) return
  const brand = card.brand || 'Card'
  return `${brand.charAt(0).toUpperCase() + brand.slice(1)} •••• ${card.last4}`
}

export function QuoteSummary({
  detail,
  checkout,
  owner,
  expired,
}: {
  detail: FactoryCustomerJobDetail
  checkout: FactoryQuoteDetail | undefined
  owner: string
  expired: boolean
}) {
  const quote = checkout?.quote ?? detail.quote
  if (!quote) return null
  const version =
    detail.current_version?.id === quote.job_version_id
      ? detail.current_version
      : undefined
  const parts = version?.submitted_inputs?.parts
  const pricing = checkout?.pricing
  const shipping = pricing?.shipping_cents ?? quote.shipping_cents
  const card = maskedCard(checkout?.default_payment_method?.card)

  const totals: [string, string][] = [
    [
      'Parts subtotal',
      quoteMoney(pricing?.subtotal_cents ?? quote.subtotal_cents),
    ],
    [
      quote.is_expedited ? 'Expedited shipping' : 'Standard shipping',
      shipping === 0 ? 'Free' : quoteMoney(shipping),
    ],
  ]
  if (pricing) {
    if (pricing.credits_applied_cents) {
      totals.push([
        'Zoo credits applied',
        quoteMoney(-pricing.credits_applied_cents),
      ])
    }
    totals.push(
      ['Tax', quoteMoney(pricing.tax_cents)],
      ['Total including tax', quoteMoney(pricing.total_cents)]
    )
    if (pricing.account_balance_adjustment_cents) {
      totals.push([
        'Account balance adjustment',
        quoteMoney(pricing.account_balance_adjustment_cents),
      ])
    }
    totals.push(['Amount due', quoteMoney(pricing.amount_due_cents)])
  } else {
    totals.push(['Total before tax', quoteMoney(quote.total_before_tax_cents)])
  }

  return (
    <section className={styles.stack} aria-label="Quote details">
      <h3 className="m-0 font-medium">Quote details</h3>
      <dl className={styles.summary}>
        <dt>Quote ID</dt>
        <dd>{quote.id}</dd>
        <dt>Quoted version</dt>
        <dd>{quote.job_version_id}</dd>
        <dt>Published</dt>
        <dd>
          <time dateTime={quote.published_at}>
            {jobTimestamp(Date.parse(quote.published_at))?.text}
          </time>
        </dd>
        <dt>{expired ? 'Expired on' : 'Valid until'}</dt>
        <dd>
          <time dateTime={quote.expires_at}>
            {jobTimestamp(Date.parse(quote.expires_at))?.text}
          </time>
        </dd>
      </dl>
      <h3 className="m-0 font-medium">Delivery</h3>
      <dl className={styles.summary}>
        <dt>Shipping address</dt>
        <dd>
          {detail.shipping_info ? (
            <MailingAddress {...detail.shipping_info} />
          ) : (
            'Shipping address unavailable'
          )}
        </dd>
        <dt>Delivery estimate</dt>
        <dd>{quote.delivery_estimate || 'Not provided'}</dd>
      </dl>
      <h3 className="m-0 font-medium">Pricing</h3>
      {!version && (
        <p className="m-0 text-2">
          Specifications for the quoted version are unavailable.
        </p>
      )}
      {quote.quote_lines?.length ? (
        <ul className="m-0 grid list-none gap-2 p-0" aria-label="Quoted parts">
          {quote.quote_lines.map((line) => {
            const part = parts?.find((item) => item.path === line.path)
            return (
              <li
                key={line.path}
                className="flex min-w-0 flex-wrap justify-between gap-x-3 border-t b-4 pt-2"
              >
                <div className="min-w-0">
                  <strong className="font-medium">{line.path}</strong>
                  <div className="text-2">
                    Quantity: {line.quantity}
                    {line.status === 'priced' && (
                      <>
                        {' '}
                        · Approx. {quoteMoney(line.price_per_part_cents)} each
                      </>
                    )}
                  </div>
                  {part && (
                    <div className="text-2">
                      {part.material} · {part.finish}
                    </div>
                  )}
                </div>
                {line.status === 'priced' ? (
                  <span className="tabular-nums">
                    {quoteMoney(line.subtotal_cents)}
                  </span>
                ) : (
                  <span>Not quoted: {line.reason}</span>
                )}
              </li>
            )
          })}
        </ul>
      ) : (
        <dl className={styles.summary}>
          {version && (
            <>
              <dt>Files</dt>
              <dd>{version.file_names.join(', ')}</dd>
            </>
          )}
          {specifications(version?.specs)
            .filter(
              ({ label }) => label !== 'quantity' || quote.part_quantity == null
            )
            .map(({ label, value }) => (
              <div key={label} className="contents">
                <dt className="first-letter:uppercase">{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          {quote.part_quantity != null && (
            <>
              <dt>Quantity</dt>
              <dd>{quote.part_quantity}</dd>
            </>
          )}
          {quote.price_per_part_cents != null && (
            <>
              <dt>Approx. price per part</dt>
              <dd>{quoteMoney(quote.price_per_part_cents)}</dd>
            </>
          )}
        </dl>
      )}
      <dl className="m-0 flex flex-col gap-1 border-t b-4 pt-2 tabular-nums">
        {totals.map(([label, amount]) => (
          <div
            key={label}
            className="flex flex-wrap justify-between gap-x-3 last:font-semibold"
          >
            <dt>{label}</dt>
            <dd className="m-0">{amount}</dd>
          </div>
        ))}
      </dl>
      <dl className={styles.summary}>
        <dt>Billing account</dt>
        <dd>{owner}</dd>
        {card && !expired && (
          <>
            <dt>Default card</dt>
            <dd>{card}</dd>
          </>
        )}
      </dl>
    </section>
  )
}
