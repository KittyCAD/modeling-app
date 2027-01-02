import {
  ApiError,
  type Client,
  factory,
  type FactoryCustomerJobDetail,
  type FactoryQuoteDetail,
} from '@kittycad/lib'
import { signal } from '@preact/signals-core'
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

export type QuotePreview = FactoryQuoteDetail | 'expired'

export function quoteActions(
  job: FactoryCustomerJobDetail,
  preview: QuotePreview | undefined,
  now = Date.now()
) {
  const quote = currentQuote(job)
  const checkout = preview === 'expired' ? undefined : preview
  const expires = Math.min(
    Date.parse(job.quote?.expires_at ?? ''),
    Date.parse(checkout?.quote.expires_at ?? job.quote?.expires_at ?? '')
  )
  const expired =
    preview === 'expired' || !Number.isFinite(expires) || now >= expires
  const paid =
    checkout?.payment_status === 'paid' ||
    checkout?.legacy_invoice?.status === 'paid'
  const awaitingDecision =
    !!quote &&
    job.job.status === 'waiting_on_customer' &&
    Number.isFinite(expires) &&
    (preview === 'expired' ||
      (quote.id === checkout?.quote.id &&
        quote.job_version_id === checkout.quote.job_version_id &&
        !checkout.legacy_invoice &&
        !checkout.payment_attempt &&
        (checkout.payment_status == null ||
          checkout.payment_status === 'declined' ||
          checkout.payment_status === 'requires_review')))
  let handoff: 'pay' | 'continue' | undefined
  if (
    job.job.status !== 'canceled' &&
    !paid &&
    checkout?.payment_attempt &&
    !checkout.legacy_invoice
  )
    handoff = 'continue'
  else if (awaitingDecision && !expired) handoff = 'pay'
  return {
    checkout,
    expires,
    expired,
    paid,
    handoff,
    canDecline: awaitingDecision,
  }
}

const changed =
  'This quote has changed or is unavailable. Refresh the job to review it.'
const uncertain =
  'Could not confirm whether the job was canceled. Refresh the job to check its status before trying again.'

export function createQuoteService(account: QuoteAccount) {
  const { org, orgId, userId, lifetime } = account
  const declining = signal<readonly string[]>([])
  const isDeclining = (jobId: string) => declining.value.includes(jobId)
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
  ): Promise<QuotePreview | Error> {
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
      return detail
    } catch (error) {
      // Billing setup can block the preview before the API checks expiry.
      // Only a current, expired offer can bypass that billing requirement.
      if (!signal.aborted && verified() && error instanceof ApiError) {
        if (
          error.status === 409 &&
          error.message ===
            'This quote has expired. Request a renewed quote before paying.'
        )
          return 'expired'
        if (
          error.status === 402 &&
          Date.parse(quote.expires_at) <= Date.now() &&
          [
            'Set up billing before checking out this quote.',
            'Set up organization billing before checking out this quote.',
            "This organization's billing does not support Factory checkout.",
          ].includes(error.message)
        )
          return 'expired'
      }
      return new Error(
        'Could not load the quote. Refresh the job and try again.'
      )
    }
  }

  async function decline(
    job: FactoryCustomerJobDetail
  ): Promise<Error | undefined> {
    const jobId = job.job.id
    if (isDeclining(jobId))
      return new Error('This job is already being canceled.')
    const quote = currentQuote(job)
    if (!quote || job.job.status !== 'waiting_on_customer' || !verified())
      return new Error(changed)
    declining.value = [...declining.peek(), jobId]
    let submitted = false
    try {
      const fresh = await account.detail(jobId, lifetime)
      if (
        fresh.job.id !== jobId ||
        fresh.job.status !== 'waiting_on_customer' ||
        fresh.quote?.id !== quote.id ||
        fresh.quote.job_version_id !== quote.job_version_id
      )
        return new Error(changed)
      const preview = await load(fresh, lifetime)
      if (isErr(preview)) return preview
      if (!verified() || !quoteActions(fresh, preview).canDecline)
        return new Error(changed)
      const params = {
        client: account.clientFor(lifetime),
        job_id: encodeURIComponent(jobId),
        quote_id: encodeURIComponent(quote.id),
      }
      submitted = true
      const result = await (org
        ? factory.decline_org_factory_quote(params)
        : factory.decline_user_factory_quote(params))
      if (!verified() || result.id !== jobId || result.status !== 'canceled')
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
      declining.value = declining.peek().filter((id) => id !== jobId)
    }
  }

  return { load, decline, isDeclining }
}
