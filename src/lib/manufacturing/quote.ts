import {
  ApiError,
  type Client,
  factory,
  type FactoryCustomerJobDetail,
  type FactoryPaymentAuthorization,
  type FactoryQuoteDetail,
  type PurchaseOutcome,
} from '@kittycad/lib'
import { signal, type ReadonlySignal } from '@preact/signals-core'
import { validate as isUuid } from 'uuid'
import { isErr } from '@src/lib/trap'

export type QuotePreview = { detail: FactoryQuoteDetail; attemptId: string }
export type PaymentResult = PurchaseOutcome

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

const unconfirmed =
  'Could not confirm the payment. Refresh the job and check Billing before trying again.'

export function paymentBlocker(
  job: FactoryCustomerJobDetail,
  detail: FactoryQuoteDetail
) {
  const { quote, pricing: p, default_payment_method: method } = detail
  const due = p.amount_due_cents
  if (
    !canDeclineQuote(job, detail) ||
    quote.total_before_tax_cents !== job.quote?.total_before_tax_cents ||
    quote.subtotal_cents !== p.subtotal_cents ||
    quote.shipping_cents !== p.shipping_cents ||
    p.subtotal_cents < 0 ||
    p.shipping_cents < 0 ||
    p.tax_cents < 0 ||
    due < 0 ||
    p.credits_applied_cents !== 0 ||
    p.subtotal_cents + p.shipping_cents !== quote.total_before_tax_cents ||
    quote.total_before_tax_cents + p.tax_cents !== p.total_cents ||
    p.total_cents + p.account_balance_adjustment_cents !== due ||
    (due > 0 &&
      (typeof p.tax_calculation_id !== 'string' ||
        !p.tax_calculation_id.trim()))
  )
    return changed
  if (due === 0) return
  if (due < 50)
    return 'The minimum card payment is $0.50. Contact support for help.'
  const card = method?.card
  const month = card?.exp_month ?? 0
  const year = card?.exp_year ?? 0
  if (
    typeof method?.id !== 'string' ||
    !method.id.trim() ||
    method.type !== 'card' ||
    typeof card?.last4 !== 'string' ||
    !/^\d{4}$/.test(card.last4) ||
    !Number.isInteger(month) ||
    month < 1 ||
    month > 12 ||
    !Number.isInteger(year) ||
    !(Date.UTC(year, month, 1) > Date.now())
  )
    return 'Update the default card in Billing, then review payment again.'
}

function authorization({
  detail,
  attemptId,
}: QuotePreview): FactoryPaymentAuthorization {
  const { amount_due_cents, tax_calculation_id } = detail.pricing
  return (
    detail.payment_attempt ?? {
      payment_attempt_id: attemptId,
      use_credits: false,
      authorized_amount_cents: amount_due_cents,
      tax_calculation_id: amount_due_cents ? tax_calculation_id : undefined,
      expected_payment_method_id: amount_due_cents
        ? detail.default_payment_method?.id
        : undefined,
    }
  )
}

function sameAuthorization(
  a: FactoryPaymentAuthorization,
  b: FactoryPaymentAuthorization
) {
  return (
    a.payment_attempt_id === b.payment_attempt_id &&
    a.use_credits === b.use_credits &&
    a.authorized_amount_cents === b.authorized_amount_cents &&
    (a.expected_payment_method_id ?? null) ===
      (b.expected_payment_method_id ?? null) &&
    (a.tax_calculation_id ?? null) === (b.tax_calculation_id ?? null)
  )
}

export function createQuoteService(account: QuoteAccount) {
  const { org, orgId, userId, lifetime } = account
  const busy = signal(false)
  // All panes for this account must preview the same attempt.
  const attempts = new Map<string, string>()
  let reviews = new WeakSet<QuotePreview>()
  function remember(key: string, id: string) {
    attempts.set(key, id)
    try {
      sessionStorage.setItem(key, id)
    } catch {
      // Restricted web storage: keep the ID for this account lifetime.
    }
    return id
  }
  function attemptFor(key: string) {
    const known = attempts.get(key)
    if (known) return known
    try {
      const stored = sessionStorage.getItem(key)
      if (stored && isUuid(stored)) {
        attempts.set(key, stored)
        return stored
      }
    } catch {
      // This session may not have access to storage.
    }
    return remember(key, crypto.randomUUID())
  }
  const attemptKey = (jobId: string, quoteId: string) =>
    JSON.stringify(['manufacturing-payment', userId, orgId, jobId, quoteId])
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
      const key = attemptKey(job.job.id, quote.id)
      const attemptId = attemptFor(key)
      const params = {
        client: account.clientFor(signal),
        job_id: encodeURIComponent(job.job.id),
        quote_id: encodeURIComponent(quote.id),
        payment_attempt_id: attemptId,
        use_credits: false,
      }
      const getQuote = org
        ? factory.get_org_factory_quote
        : factory.get_user_factory_quote
      let previewId = attemptId
      const detail = await getQuote(params).catch((error: unknown) => {
        // An old, voided invoice ID can block the read after a lost decline
        // response. Probe once without writing; Factory returns any reservation.
        if (
          !(error instanceof ApiError) ||
          ![402, 409].includes(error.status) ||
          signal.aborted ||
          !verified() ||
          job.job.status !== 'waiting_on_customer'
        )
          return
        previewId = crypto.randomUUID()
        return getQuote({ ...params, payment_attempt_id: previewId })
      })
      if (!detail) return new Error(changed)
      const { pricing, payment_attempt } = detail
      if (
        signal.aborted ||
        !verified() ||
        attempts.get(key) !== attemptId ||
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
          (!isUuid(payment_attempt.payment_attempt_id) ||
            !Number.isSafeInteger(payment_attempt.authorized_amount_cents)))
      )
        return new Error(changed)
      const resolvedId = payment_attempt?.payment_attempt_id ?? previewId
      if (resolvedId !== attemptId) remember(key, resolvedId)
      return { detail, attemptId: resolvedId }
    } catch {
      return new Error(
        'Could not load the quote. Refresh the job and try again.'
      )
    }
  }

  async function refresh(
    job: FactoryCustomerJobDetail,
    cancellation: AbortSignal
  ) {
    const quote = currentQuote(job)
    if (!quote || !verified() || cancellation.aborted) return new Error(changed)
    const signal = AbortSignal.any([
      lifetime,
      cancellation,
      AbortSignal.timeout(30_000),
    ])
    const fresh = await account
      .detail(job.job.id, signal)
      .catch(() => undefined)
    if (
      !fresh ||
      fresh.job.id !== job.job.id ||
      fresh.quote?.id !== quote.id ||
      fresh.quote.job_version_id !== quote.job_version_id ||
      fresh.quote.total_before_tax_cents !== quote.total_before_tax_cents
    )
      return new Error(changed)
    const preview = await load(fresh, signal)
    if (isErr(preview)) return preview
    if (signal.aborted || !verified()) return new Error(changed)
    return { fresh, preview }
  }

  async function review(
    job: FactoryCustomerJobDetail,
    cancellation: AbortSignal
  ): Promise<QuotePreview | Error> {
    const result = await refresh(job, cancellation)
    if (isErr(result)) return result
    const { fresh, preview } = result
    const reason =
      paymentBlocker(fresh, preview.detail) ??
      paymentBlocker(job, preview.detail)
    if (reason) return new Error(reason)
    reviews.add(preview)
    return preview
  }

  async function purchase(
    job: FactoryCustomerJobDetail,
    reviewed: QuotePreview,
    resume: boolean
  ): Promise<PaymentResult | Error> {
    if (busy.peek()) return new Error('A quote action is already in progress.')
    if (!resume && !reviews.has(reviewed)) return new Error(changed)
    busy.value = true
    const { attemptId, detail } = reviewed
    const key = attemptKey(job.job.id, detail.quote.id)
    try {
      const result = await refresh(job, lifetime)
      if (isErr(result)) return result
      const { fresh, preview } = result
      const checkout = preview.detail
      const active = checkout.payment_attempt
      const body = authorization(reviewed)
      if (
        !verified() ||
        preview.attemptId !== attemptId ||
        detail.quote.id !== checkout.quote.id ||
        detail.quote.job_version_id !== checkout.quote.job_version_id ||
        checkout.legacy_invoice
      )
        return new Error(changed)
      if (resume) {
        // Reconcile only a reservation the server still recognizes, even after fulfillment.
        if (
          !active ||
          !sameAuthorization(body, active) ||
          typeof active.use_credits !== 'boolean' ||
          active.authorized_amount_cents < 0 ||
          (active.authorized_amount_cents > 0 &&
            (!active.expected_payment_method_id || !active.tax_calculation_id))
        )
          return new Error(unconfirmed)
        if (checkout.payment_status === 'paid')
          return {
            payment_attempt_id: attemptId,
            status: 'paid',
            credits_cents: checkout.pricing.credits_applied_cents,
          }
        if (
          checkout.payment_status !== 'processing' &&
          checkout.payment_status !== 'requires_action'
        )
          return new Error(unconfirmed)
      } else {
        const reason =
          paymentBlocker(fresh, checkout) ?? paymentBlocker(job, detail)
        if (reason) return new Error(reason)
        // A new preview can mint another tax ID. Send the calculation the buyer reviewed.
        const terms = authorization(preview)
        if (
          !sameAuthorization(body, {
            ...terms,
            tax_calculation_id: body.tax_calculation_id,
          }) ||
          detail.pricing.tax_cents !== checkout.pricing.tax_cents ||
          detail.pricing.subtotal_cents !== checkout.pricing.subtotal_cents ||
          detail.pricing.shipping_cents !== checkout.pricing.shipping_cents ||
          (body.authorized_amount_cents > 0 &&
            detail.default_payment_method?.card?.last4 !==
              checkout.default_payment_method?.card?.last4)
        )
          return new Error(changed)
      }
      const params = {
        client: account.clientFor(
          AbortSignal.any([lifetime, AbortSignal.timeout(90_000)])
        ),
        job_id: encodeURIComponent(job.job.id),
        quote_id: encodeURIComponent(detail.quote.id),
        body,
      }
      // A lost response consumes every open confirmation, but retains the same attempt ID.
      reviews = new WeakSet()
      const outcome = await (org
        ? factory.pay_org_factory_quote(params)
        : factory.pay_user_factory_quote(params)
      ).catch((error: unknown) => {
        if (error instanceof ApiError && error.status === 402)
          return 402 as const
        return new Error(unconfirmed)
      })
      if (isErr(outcome)) return outcome
      if (
        !verified() ||
        (outcome !== 402 && outcome?.payment_attempt_id !== attemptId)
      )
        return new Error(unconfirmed)
      if (
        outcome === 402 ||
        outcome.status === 'declined' ||
        outcome.status === 'requires_review'
      ) {
        // This authorization is finished. The next explicit review fetches
        // the job and reconciles any reservation before allowing a new payment.
        if (attempts.get(key) === attemptId) remember(key, crypto.randomUUID())
        return outcome === 402
          ? new Error(
              'Payment was not accepted. Check Billing before trying again.'
            )
          : outcome
      }
      if (
        outcome.status === 'paid' ||
        outcome.status === 'processing' ||
        (outcome.status === 'requires_action' &&
          typeof outcome.client_secret === 'string' &&
          outcome.client_secret)
      )
        return outcome
      return new Error(unconfirmed)
    } catch {
      return new Error(unconfirmed)
    } finally {
      busy.value = false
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
      const updated = await refresh(job, lifetime)
      if (isErr(updated)) return updated
      const { fresh, preview } = updated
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

  return {
    load,
    decline,
    review,
    pay: (job: FactoryCustomerJobDetail, reviewed: QuotePreview) =>
      purchase(job, reviewed, false),
    resume: (job: FactoryCustomerJobDetail, reviewed: QuotePreview) =>
      purchase(job, reviewed, true),
    busy: busy as ReadonlySignal<boolean>,
  }
}
