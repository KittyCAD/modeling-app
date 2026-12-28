import { useSignals } from '@preact/signals-react/runtime'
import type {
  FactoryCustomerJobDetail,
  FactoryQuoteDetail,
} from '@kittycad/lib'
import { useEffect, useRef, useState } from 'react'
import { ActionButton } from '@src/components/ActionButton'
import { DeleteConfirmationDialog } from '@src/components/DeleteProjectDialog'
import { isErr } from '@src/lib/trap'
import type { FactoryAccount, RecentJob } from '@src/lib/manufacturing/account'
import { useOpenManufacture } from '@src/lib/manufacturing/openWorkspace'
import { Portal } from '@src/lib/manufacturing/Portal'
import { canDeclineQuote } from '@src/lib/manufacturing/quote'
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
  const [checkout, setCheckout] = useState<FactoryQuoteDetail>()
  const [message, setMessage] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [attempt, refresh] = useState(0)
  const [now, setNow] = useState(Date.now)
  const heading = useRef<HTMLHeadingElement>(null)
  const mounted = useRef(false)
  const busy = account.quotes.busy.value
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
    setCheckout(undefined)
    setConfirming(false)
    if (canceled) return
    void account.quotes.load(job, controller.signal).then((result) => {
      if (controller.signal.aborted || account.lifetime.aborted) return
      if (isErr(result)) setMessage(result.message)
      else setCheckout(result.detail)
    })
    return () => controller.abort()
  }, [account, job, attempt, canceled])
  // The customer can finish checkout in a browser while this pane stays open.
  useEffect(() => {
    if (canceled || confirming) return
    function onFocus() {
      if (account.quotes.busy.peek()) return
      refresh((n) => n + 1)
      if (!account.loading.peek()) void account.refresh()
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [account, canceled, confirming])

  async function decline() {
    if (account.quotes.busy.peek()) return
    setConfirming(false)
    const result = await account.quotes.decline(job)
    if (account.lifetime.aborted) return
    void account.refresh()
    if (!mounted.current) return
    if (result) {
      setCheckout(undefined)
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
    (checkout.payment_attempt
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
          {handoff && (
            <div className={styles.stack}>
              <p className="m-0">
                {handoff === 'continue'
                  ? 'A payment is already in progress. Continue on the Zoo website to check its status or verify your card.'
                  : 'On the Zoo website, check the current quote and select Review Payment. Confirm the total and card before choosing Accept quote and pay.'}
              </p>
              <Portal job={job.job.id} quote={handoff} variant="primary" />
            </div>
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
          {checkout && !expired && canDeclineQuote(job, checkout) && (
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
          {message && (
            <ActionButton
              Element="button"
              variant="secondary"
              disabled={busy}
              onClick={() => refresh(attempt + 1)}
            >
              Retry
            </ActionButton>
          )}
          {!handoff && <Portal job={job.job.id} quote />}
        </section>
      </div>
    </div>
  )
}
