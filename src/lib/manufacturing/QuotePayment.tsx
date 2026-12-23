import { ActionButton } from '@src/components/ActionButton'
import { Link } from '@src/lib/account/resources'
import { maskedCard, quoteMoney } from '@src/lib/manufacturing/QuoteSummary'
import { type QuotePreview, paymentBlocker } from '@src/lib/manufacturing/quote'
import type { FactoryCustomerJobDetail } from '@kittycad/lib'
import { useEffect, useRef } from 'react'
import styles from './Factory.module.css'

export type PaymentStep = 'ready' | 'confirm' | 'processing' | 'verify'

export function QuotePayment({
  job,
  preview,
  step,
  busy,
  manage,
  expired,
  onReview,
  onPay,
  onCancel,
  onRefresh,
  onResume,
}: {
  job: FactoryCustomerJobDetail
  preview: QuotePreview
  step: PaymentStep
  busy: boolean
  manage: boolean
  expired: boolean
  onReview: () => void
  onPay: () => void
  onCancel: () => void
  onRefresh: () => void
  onResume: () => void
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    heading.current?.focus()
  }, [step])
  const { detail } = preview
  if (detail.legacy_invoice)
    return <p>Check the invoice on the website for payment details.</p>
  if (step === 'verify' || step === 'processing' || detail.payment_attempt) {
    const amount =
      detail.payment_attempt?.authorized_amount_cents ??
      detail.pricing.amount_due_cents
    return (
      <div className={styles.stack}>
        <h3 ref={heading} tabIndex={-1} className="m-0 font-medium">
          Payment in progress
        </h3>
        <p className="m-0">
          Your existing payment is for {quoteMoney(amount)}.
        </p>
        <ActionButton
          Element="button"
          variant="primary"
          disabled={busy}
          onClick={onResume}
        >
          {busy
            ? 'Checking payment…'
            : step === 'verify'
              ? 'Verify card payment'
              : 'Check payment status'}
        </ActionButton>
      </div>
    )
  }
  if (job.job.status === 'blocked')
    return <p>Check Billing or contact support for help with this invoice.</p>
  if (expired || job.job.status !== 'waiting_on_customer') return null
  const due = detail.pricing.amount_due_cents
  const reason = paymentBlocker(job, detail)
  if (step === 'confirm' && !reason)
    return (
      <section className={styles.stack} aria-label="Confirm your order">
        <h3 ref={heading} tabIndex={-1} className="m-0 font-medium">
          Confirm your order
        </h3>
        <p className="m-0">
          {due > 0 ? (
            <>
              Accepting this quote immediately charges{' '}
              <strong>{quoteMoney(due)}</strong> to{' '}
              <strong>{maskedCard(detail.default_payment_method?.card)}</strong>
              , including tax.
            </>
          ) : (
            'Accepting this quote places your order. No card payment is due.'
          )}
        </p>
        <div className={styles.actions}>
          <ActionButton
            Element="button"
            variant="secondary"
            disabled={busy}
            onClick={onCancel}
          >
            Cancel
          </ActionButton>
          <ActionButton
            Element="button"
            variant="primary"
            disabled={busy}
            onClick={onPay}
          >
            {busy
              ? 'Processing payment…'
              : due > 0
                ? 'Accept quote and pay'
                : 'Accept quote'}
          </ActionButton>
        </div>
      </section>
    )
  return (
    <div className={styles.stack}>
      {reason && (
        <p role="status" className={styles.submissionWarning}>
          {reason}
        </p>
      )}
      {due > 0 &&
        (manage ? (
          <Link to="/account/billing#payment-methods" variant="secondary">
            Manage payment methods
          </Link>
        ) : (
          <p className="m-0 text-2">
            Ask an organization administrator to change the default card.
          </p>
        ))}
      <div className={styles.actions}>
        <ActionButton
          Element="button"
          variant="secondary"
          onClick={onRefresh}
          disabled={busy}
        >
          Refresh payment method
        </ActionButton>
        <ActionButton
          Element="button"
          variant="primary"
          onClick={onReview}
          disabled={!!reason || busy}
        >
          {busy ? 'Checking payment…' : 'Review and pay'}
        </ActionButton>
      </div>
    </div>
  )
}
