import {
  ApiError,
  type Client,
  factory,
  type FactoryCustomerJobDetail,
  type FactoryQuoteDetail,
} from '@kittycad/lib'
import { signal, type ReadonlySignal } from '@preact/signals-core'
import { isErr } from '@src/lib/trap'

interface QuoteAccount {
  org: boolean
  orgId?: string
  userId: string
  lifetime: AbortSignal
  verified: () => boolean
  clientFor: (signal: AbortSignal) => Client
  detail: (
    jobId: string,
    signal: AbortSignal
  ) => Promise<FactoryCustomerJobDetail>
}

function currentQuote({
  job,
  current_version,
  quote,
}: FactoryCustomerJobDetail) {
  return job.id &&
    quote?.id &&
    quote.job_version_id &&
    quote.job_version_id === current_version?.id &&
    quote.job_version_id === job.current_version_id
    ? quote
    : undefined
}

export function canDeclineQuote(
  job: FactoryCustomerJobDetail,
  detail: FactoryQuoteDetail
) {
  const quote = currentQuote(job)
  return (
    !!quote &&
    Date.parse(quote.expires_at) > Date.now() &&
    Date.parse(detail.quote.expires_at) > Date.now() &&
    job.job.status === 'waiting_on_customer' &&
    quote.id === detail.quote.id &&
    quote.job_version_id === detail.quote.job_version_id &&
    !detail.legacy_invoice &&
    !detail.payment_attempt &&
    (detail.payment_status == null ||
      detail.payment_status === 'declined' ||
      detail.payment_status === 'requires_review')
  )
}

const changed =
  'This quote has changed or is unavailable. Refresh the job to review it.'
const uncertain =
  'Could not confirm whether the job was canceled. Refresh the job to check its status before trying again.'

export function createQuoteService(account: QuoteAccount) {
  const { org, orgId, userId, lifetime } = account
  const busy = signal(false)
  // All panes for this account must preview the same attempt.
  const attempts = new Map<string, string>()
  const verified = () =>
    !!userId &&
    (org ? !!orgId : !orgId) &&
    !lifetime.aborted &&
    account.verified()

  async function load(
    job: FactoryCustomerJobDetail,
    cancellation: AbortSignal
  ) {
    const quote = currentQuote(job)
    if (!quote || cancellation.aborted || !verified()) return new Error(changed)
    const signal = AbortSignal.any([
      lifetime,
      cancellation,
      AbortSignal.timeout(30_000),
    ])
    try {
      const attemptId = attempts.get(quote.id) ?? crypto.randomUUID()
      attempts.set(quote.id, attemptId)
      const params = {
        client: account.clientFor(signal),
        job_id: encodeURIComponent(job.job.id),
        quote_id: encodeURIComponent(quote.id),
        payment_attempt_id: attemptId,
        use_credits: false,
      }
      const detail = await (org
        ? factory.get_org_factory_quote(params)
        : factory.get_user_factory_quote(params))
      const { pricing, payment_attempt } = detail
      if (
        signal.aborted ||
        !verified() ||
        attempts.get(quote.id) !== attemptId ||
        detail.quote.id !== quote.id ||
        detail.quote.job_version_id !== quote.job_version_id ||
        pricing.quote_id !== quote.id ||
        pricing.currency.toLowerCase() !== 'usd' ||
        ![
          pricing.subtotal_cents,
          pricing.shipping_cents,
          pricing.tax_cents,
          pricing.total_cents,
          pricing.available_credits_cents,
          pricing.credits_applied_cents,
          pricing.account_balance_adjustment_cents,
          pricing.amount_due_cents,
        ].every(Number.isSafeInteger) ||
        (payment_attempt &&
          (!payment_attempt.payment_attempt_id ||
            !Number.isSafeInteger(payment_attempt.authorized_amount_cents)))
      )
        return new Error(changed)
      // Website checkout owns its payment attempt. A later preview must not
      // reuse that ID after the bank declines it and the invoice is voided.
      return {
        detail,
        attemptId: payment_attempt?.payment_attempt_id ?? attemptId,
      }
    } catch {
      return new Error(
        'Could not load the quote. Refresh the job and try again.'
      )
    }
  }

  async function decline(
    job: FactoryCustomerJobDetail
  ): Promise<Error | undefined> {
    if (busy.peek()) return new Error('A quote action is already in progress.')
    const quote = currentQuote(job)
    if (!quote || job.job.status !== 'waiting_on_customer' || !verified())
      return new Error(changed)
    busy.value = true
    let submitted = false
    try {
      const fresh = await account.detail(job.job.id, lifetime)
      if (
        fresh.job.id !== job.job.id ||
        fresh.job.status !== 'waiting_on_customer' ||
        fresh.quote?.id !== quote.id ||
        fresh.quote.job_version_id !== quote.job_version_id
      )
        return new Error(changed)
      const preview = await load(fresh, lifetime)
      if (isErr(preview)) return preview
      if (!verified() || !canDeclineQuote(fresh, preview.detail))
        return new Error(changed)
      const params = {
        client: account.clientFor(lifetime),
        job_id: encodeURIComponent(job.job.id),
        quote_id: encodeURIComponent(quote.id),
      }
      submitted = true
      const result = await (org
        ? factory.decline_org_factory_quote(params)
        : factory.decline_user_factory_quote(params))
      if (
        !verified() ||
        result.id !== job.job.id ||
        result.status !== 'canceled'
      )
        return new Error(uncertain)
    } catch (error) {
      if (!submitted)
        return new Error(
          'Could not verify this job. Refresh the job and try again.'
        )
      if (
        error instanceof ApiError &&
        error.status >= 400 &&
        error.status < 500 &&
        error.status !== 408
      )
        return new Error(
          'Could not decline the quote. Refresh the job and try again.'
        )
      return new Error(uncertain)
    } finally {
      busy.value = false
    }
  }

  return { load, decline, busy: busy as ReadonlySignal<boolean> }
}
