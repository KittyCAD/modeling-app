import { useSignals } from '@preact/signals-react/runtime'
import type { FactoryCustomerJobDetail } from '@kittycad/lib'
import { useEffect, useRef, useState } from 'react'
import { ActionButton } from '@src/components/ActionButton'
import { DeleteConfirmationDialog } from '@src/components/DeleteProjectDialog'
import { isErr } from '@src/lib/trap'
import type { FactoryAccount, RecentJob } from '@src/lib/manufacturing/account'
import { useOpenManufacture } from '@src/lib/manufacturing/openWorkspace'
import { Portal } from '@src/lib/manufacturing/Portal'
import {
  QuotePayment,
  type PaymentStep,
} from '@src/lib/manufacturing/QuotePayment'
import { verifyCard } from '@src/lib/manufacturing/verifyCard'
import {
  canDeclineQuote,
  type QuotePreview,
} from '@src/lib/manufacturing/quote'
import { QuoteSummary } from '@src/lib/manufacturing/QuoteSummary'
import styles from './Factory.module.css'

// List responses don't include offers. Only the expanded row needs a lookup.
export function QuoteRowAction({
  account,
  job,
}: {
  account: FactoryAccount
  job: RecentJob
}) {
  const open = useOpenManufacture()
  const [available, setAvailable] = useState(false)
  useEffect(() => {
    setAvailable(false)
    if (!job.jobVersionId || !job.awaitingQuoteDecision) return
    const controller = new AbortController()
    void account
      .detail(job.id, controller.signal)
      .then((detail) => {
        if (
          !controller.signal.aborted &&
          !account.lifetime.aborted &&
          detail.job.id === job.id
        )
          setAvailable(!!detail.quote)
      })
      .catch(() => {
        /* Job details still offers a fresh read. */
      })
    return () => controller.abort()
  }, [
    account,
    job.id,
    job.updatedAt,
    job.jobVersionId,
    job.awaitingQuoteDecision,
  ])
  return available ? (
    <ActionButton
      Element="button"
      variant="primary"
      size="sm"
      onClick={() => open({ job: job.id, quote: true })}
    >
      View quote
    </ActionButton>
  ) : null
}

export function QuotePanel({
  account,
  job,
  back,
}: {
  account: FactoryAccount
  job: FactoryCustomerJobDetail
  back: (message?: string) => void
}) {
  useSignals()
  const [preview, setPreview] = useState<QuotePreview>()
  const checkout = preview?.detail
  const [step, setStep] = useState<PaymentStep>('ready')
  const [working, setWorking] = useState(false)
  const secret = useRef<string | undefined>(undefined)
  const operation = useRef<AbortController | undefined>(undefined)
  const [message, setMessage] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [attempt, refresh] = useState(0)
  const [now, setNow] = useState(Date.now)
  const heading = useRef<HTMLHeadingElement>(null)
  const mounted = useRef(false)
  const busy = working || account.quotes.busy.value
  const canceled = job.job.status === 'canceled'
  const expires = Date.parse(
    checkout?.quote.expires_at ?? job.quote?.expires_at ?? ''
  )
  const expired = !Number.isFinite(expires) || now >= expires
  useEffect(() => {
    mounted.current = true
    heading.current?.focus()
    return () => {
      mounted.current = false
      operation.current?.abort()
      secret.current = undefined
    }
  }, [])
  useEffect(() => {
    if (expired) return
    const timer = setTimeout(
      () => setNow(Date.now()),
      Math.min(2147483647, Math.max(1, expires - Date.now()))
    )
    return () => clearTimeout(timer)
  }, [expires, expired, now])
  useEffect(() => {
    const controller = new AbortController()
    setMessage('')
    setPreview(undefined)
    setStep('ready')
    secret.current = undefined
    setConfirming(false)
    if (canceled) return
    void account.quotes.load(job, controller.signal).then((result) => {
      if (controller.signal.aborted || account.lifetime.aborted) return
      if (isErr(result)) setMessage(result.message)
      else setPreview(result)
    })
    return () => controller.abort()
  }, [account, job, attempt, canceled])
  useEffect(() => {
    if (!preview || confirming) return
    const reload = () => {
      if (!operation.current && !account.quotes.busy.peek())
        refresh((n) => n + 1)
    }
    window.addEventListener('focus', reload)
    return () => window.removeEventListener('focus', reload)
  }, [account, preview, step, confirming])

  async function payment(action: 'review' | 'pay' | 'resume') {
    if (
      !preview ||
      operation.current ||
      account.quotes.busy.peek() ||
      !account.verified()
    )
      return
    const controller = new AbortController()
    operation.current = controller
    const signal = AbortSignal.any([controller.signal, account.lifetime])
    setWorking(true)
    setMessage('')
    try {
      if (action === 'review') {
        const review = await account.quotes.review(job, signal)
        if (signal.aborted) return
        if (isErr(review)) {
          setPreview(undefined)
          setMessage(review.message)
          return
        }
        setPreview(review)
        setStep('confirm')
        return
      }
      if (action === 'resume' && secret.current) {
        const verified = await verifyCard(secret.current, signal)
        if (signal.aborted || !account.verified()) return
        if (!verified) {
          setMessage(
            'Card verification was interrupted or unavailable. Try again or continue on the website.'
          )
          return
        }
        secret.current = undefined
      }
      const result = await account.quotes[action](job, preview)
      if (account.lifetime.aborted) return
      if (isErr(result) || result.status === 'paid') void account.refresh()
      if (signal.aborted || !account.verified()) return
      if (isErr(result)) {
        setPreview(undefined)
        setMessage(result.message)
      } else if (result.status === 'paid') {
        back('Quote accepted')
      } else if (result.status === 'requires_action' && result.client_secret) {
        secret.current = result.client_secret
        setStep('verify')
      } else if (result.status === 'processing') {
        setStep('processing')
      } else {
        setPreview(undefined)
        setMessage(
          result.status === 'declined'
            ? 'Your card was declined. Check your payment method before reviewing again.'
            : 'Review the updated payment details before continuing.'
        )
      }
    } catch {
      if (!signal.aborted) {
        setPreview(undefined)
        setMessage(
          'Could not confirm payment status. Refresh the quote before continuing.'
        )
      }
    } finally {
      operation.current = undefined
      if (!signal.aborted) setWorking(false)
    }
  }

  async function decline() {
    if (account.quotes.busy.peek()) return
    setConfirming(false)
    const result = await account.quotes.decline(job)
    if (account.lifetime.aborted) return
    void account.refresh()
    if (!mounted.current) return
    if (result) {
      setPreview(undefined)
      setMessage(result.message)
    } else back('Quote declined. This job is canceled.')
  }
  const paid =
    checkout?.payment_status === 'paid' ||
    checkout?.legacy_invoice?.status === 'paid'
  const handoff =
    !canceled &&
    !paid &&
    checkout &&
    !checkout.legacy_invoice &&
    (checkout.payment_attempt || step === 'verify' || step === 'processing'
      ? 'continue'
      : !expired && canDeclineQuote(job, checkout)
        ? 'pay'
        : undefined)
  return (
    <div className={styles.area}>
      <div className={styles.history}>
        <section className={styles.stack}>
          <ActionButton
            Element="button"
            variant="ghost"
            className="self-start"
            onClick={() => back()}
          >
            Back to job
          </ActionButton>
          <h2 tabIndex={-1} ref={heading} className={styles.title}>
            Job {job.job.id.slice(0, 8)}
          </h2>
          {canceled ? (
            <p role="status">This job is canceled.</p>
          ) : paid ? (
            <p role="status">Quote accepted</p>
          ) : (
            job.job.status === 'waiting_on_customer' &&
            expired &&
            !checkout?.payment_attempt && (
              <p role="status" className={styles.submissionWarning}>
                This quote has expired. Contact Zoo Manufacturing for an updated
                quote.
              </p>
            )
          )}
          <QuoteSummary
            detail={job}
            checkout={checkout}
            owner={account.owner}
            expired={expired}
          />
          {message && <div role="alert">{message}</div>}
          {!canceled && !checkout && !message && (
            <p role="status">Checking quote…</p>
          )}
          {preview && !paid && !canceled && (
            <QuotePayment
              job={job}
              preview={preview}
              step={step}
              busy={busy}
              manage={account.canManageBilling()}
              expired={expired}
              onReview={() => void payment('review')}
              onPay={() => void payment('pay')}
              onResume={() => void payment('resume')}
              onCancel={() => {
                setStep('ready')
                setMessage('')
              }}
              onRefresh={() => refresh((n) => n + 1)}
            />
          )}
          {checkout &&
            step === 'ready' &&
            !expired &&
            canDeclineQuote(job, checkout) && (
              <ActionButton
                Element="button"
                variant="secondary"
                disabled={busy}
                onClick={() => setConfirming(true)}
              >
                Decline quote
              </ActionButton>
            )}
          {confirming && checkout && !expired && (
            <DeleteConfirmationDialog
              title="Decline quote and cancel job?"
              dismissButtonText="Keep job"
              confirmButtonText="Decline quote and cancel job"
              confirmDisabled={busy}
              onDismiss={() => setConfirming(false)}
              onConfirm={() => void decline()}
            >
              Your job details and files will remain available. No payment will
              be collected.
            </DeleteConfirmationDialog>
          )}
          {message && !preview && (
            <ActionButton
              Element="button"
              variant="secondary"
              disabled={busy}
              onClick={() => refresh(attempt + 1)}
            >
              Refresh quote
            </ActionButton>
          )}
          <Portal job={job.job.id} quote={handoff || true} />
        </section>
      </div>
    </div>
  )
}
