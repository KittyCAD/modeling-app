import {
  Client,
  type FactoryCustomerJobDetail,
  type FactoryQuoteDetail,
} from '@kittycad/lib'
import { afterEach, expect, it, vi } from 'vitest'
import { createQuoteService } from '@src/lib/manufacturing/quote'

const date = '2026-12-10T00:00:00Z'
const quote = {
  id: 'offer',
  job_version_id: 'revision',
  is_expedited: false,
  published_at: date,
  expires_at: '2099-12-17T00:00:00Z',
  delivery_estimate: 'Three weeks',
  subtotal_cents: 100,
  shipping_cents: 0,
  total_before_tax_cents: 100,
}
const job: FactoryCustomerJobDetail = {
  job: {
    id: 'job',
    status: 'waiting_on_customer',
    current_version_id: 'revision',
    created_at: date,
    updated_at: date,
  },
  current_version: {
    id: 'revision',
    created_at: date,
    files: [],
    file_names: [],
    specs: '',
  },
  is_expedited: false,
  quote,
}
const preview: FactoryQuoteDetail = {
  quote,
  pricing: {
    quote_id: quote.id,
    currency: 'usd',
    subtotal_cents: 100,
    shipping_cents: 0,
    tax_cents: 5,
    total_cents: 105,
    credits_applied_cents: 0,
    available_credits_cents: 0,
    account_balance_adjustment_cents: -5,
    amount_due_cents: 100,
  },
}
const checkout: FactoryQuoteDetail = {
  ...preview,
  pricing: { ...preview.pricing, tax_calculation_id: 'reviewed' },
  default_payment_method: {
    id: 'saved',
    type: 'card',
    billing_info: {},
    created_at: date,
    card: { exp_year: 2099, exp_month: 1, last4: '1234' },
  },
}
afterEach(() => vi.unstubAllGlobals())

function setup(org = false, userId = 'user') {
  const lifetime = new AbortController()
  const request = vi.fn<typeof fetch>(async () => Response.json(preview))
  const detail = vi.fn(async () => job)
  const verified = vi.fn(() => true)
  const service = createQuoteService({
    userId,
    org,
    orgId: org ? 'org' : undefined,
    lifetime: lifetime.signal,
    verified,
    detail,
    clientFor: () =>
      new Client({ baseUrl: 'https://test.invalid', fetch: request }),
  })
  return { lifetime, request, detail, service, verified }
}

it('shares an attempt across panes and follows a purchase started elsewhere', async () => {
  const { service, request } = setup()
  const load = () => service.load(job, new AbortController().signal)
  const [a, b] = await Promise.all([load(), load()])
  expect(a).toMatchObject({ detail: preview, attemptId: expect.any(String) })
  expect(b).toEqual(a)
  expect(request.mock.calls[0][0]).toEqual(request.mock.calls[1][0])
  const url = new URL(String(request.mock.calls[0][0]))
  expect(url.pathname).toBe('/user/factory/jobs/job/quotes/offer')
  expect(url.searchParams.get('use_credits')).toBe('false')
  const id = crypto.randomUUID()
  request.mockResolvedValueOnce(
    Response.json({
      ...preview,
      payment_attempt: { payment_attempt_id: id, authorized_amount_cents: 100 },
    })
  )
  expect(await load()).toMatchObject({ attemptId: id })
  await load()
  expect(String(request.mock.calls[3][0])).toContain('payment_attempt_id=' + id)
})

it('rechecks the job and allows one org decline across panes', async () => {
  const { service, request, detail } = setup(true)
  request
    .mockResolvedValueOnce(Response.json(preview))
    .mockResolvedValueOnce(Response.json({ id: 'job', status: 'canceled' }))
  const declining = service.decline(job)
  expect(service.busy.value).toBe(true)
  expect(await service.decline(job)).toBeInstanceOf(Error)
  expect(await declining).toBeUndefined()
  expect(service.busy.value).toBe(false)
  expect(detail).toHaveBeenCalledOnce()
  expect(
    request.mock.calls.map(([url]) => new URL(String(url)).pathname)
  ).toEqual([
    '/org/factory/jobs/job/quotes/offer',
    '/org/factory/jobs/job/quotes/offer/decline',
  ])
})

it('stops if the quoted revision changes or the account is unverified', async () => {
  const { service, request, detail, verified } = setup()
  detail.mockResolvedValueOnce({
    ...job,
    job: { ...job.job, current_version_id: 'other' },
  })
  expect(await service.decline(job)).toBeInstanceOf(Error)
  verified.mockReturnValue(false)
  expect(await service.load(job, new AbortController().signal)).toBeInstanceOf(
    Error
  )
  expect(request).not.toHaveBeenCalled()
})

it.each([
  { quote: { ...quote, expires_at: '2001-01-01T00:00:00Z' } },
  { payment_status: 'paid' },
  { payment_status: 'processing' },
  { legacy_invoice: { status: 'open' } },
  {
    payment_attempt: {
      payment_attempt_id: 'active',
      authorized_amount_cents: 100,
    },
  },
  { quote: { ...quote, job_version_id: 'other' } },
  { pricing: { ...preview.pricing, quote_id: 'other' } },
  { pricing: { ...preview.pricing, currency: 'eur' } },
  { pricing: { ...preview.pricing, amount_due_cents: 1.5 } },
])(
  'does not decline with a blocked or invalid checkout %j',
  async (overrides) => {
    const { service, request } = setup()
    request.mockResolvedValueOnce(Response.json({ ...preview, ...overrides }))
    expect(await service.decline(job)).toBeInstanceOf(Error)
    expect(request).toHaveBeenCalledOnce()
  }
)

it('discards a late checkout after account disposal', async () => {
  const { service, request, lifetime } = setup()
  request.mockImplementationOnce(async () => {
    lifetime.abort()
    return Response.json(preview)
  })
  expect(await service.decline(job)).toBeInstanceOf(Error)
  expect(request).toHaveBeenCalledOnce()
})

it('reports an uncertain decline without leaking server text or replaying the write', async () => {
  const { service, request } = setup()
  request
    .mockResolvedValueOnce(Response.json(preview))
    .mockRejectedValueOnce(new Error('private'))
  const result = await service.decline(job)
  expect(result?.message).toContain('Could not confirm')
  expect(result?.message).not.toContain('private')
  expect(request).toHaveBeenCalledTimes(2)
})

const signal = new AbortController().signal

async function reviewed(org = false) {
  const context = setup(org)
  context.request.mockImplementation(async () => Response.json(checkout))
  const review = await context.service.review(job, signal)
  if (review instanceof Error) throw review
  const body = {
    payment_attempt_id: review.attemptId,
    authorized_amount_cents: 100,
    expected_payment_method_id: 'saved',
    tax_calculation_id: 'reviewed',
    use_credits: false,
  }
  return { ...context, review, body }
}

it.each([false, true])(
  'uses reviewed tax and card and locks other actions (org: %s)',
  async (org) => {
    const { service, review, request, body, detail } = await reviewed(org)
    request
      .mockResolvedValueOnce(
        Response.json({
          ...checkout,
          pricing: { ...checkout.pricing, tax_calculation_id: 'refreshed' },
        })
      )
      .mockResolvedValueOnce(
        Response.json({
          status: 'paid',
          payment_attempt_id: review.attemptId,
          credits_cents: 0,
        })
      )
    const paying = service.pay(job, review)
    expect(await service.pay(job, review)).toBeInstanceOf(Error)
    expect(await service.decline(job)).toBeInstanceOf(Error)
    expect(await paying).toMatchObject({ status: 'paid' })
    expect(detail).toHaveBeenCalledTimes(2)
    expect(request).toHaveBeenCalledTimes(3)
    const [url, options] = request.mock.calls[2]
    expect(new URL(String(url)).pathname).toBe(
      '/' + (org ? 'org' : 'user') + '/factory/jobs/job/quotes/offer/pay'
    )
    expect(options?.method).toBe('POST')
    expect(JSON.parse(String(options?.body))).toEqual(body)
  }
)

it.each([
  {
    default_payment_method: {
      ...checkout.default_payment_method,
      id: 'different',
    },
  },
  {
    default_payment_method: {
      ...checkout.default_payment_method,
      card: { exp_year: 2000, exp_month: 6, last4: '1234' },
    },
  },
  {
    pricing: {
      ...checkout.pricing,
      tax_cents: 6,
      total_cents: 106,
      amount_due_cents: 101,
    },
  },
  {
    pricing: {
      ...checkout.pricing,
      amount_due_cents: 49,
      account_balance_adjustment_cents: -56,
    },
  },
  { pricing: { ...checkout.pricing, tax_calculation_id: undefined } },
  { quote: { ...quote, expires_at: '2001-01-01T00:00:00Z' } },
  { payment_status: 'processing' },
])('requires a fresh review if checkout changes: %#', async (change) => {
  const { service, review, request } = await reviewed()
  request.mockResolvedValueOnce(Response.json({ ...checkout, ...change }))
  expect(await service.pay(job, review)).toBeInstanceOf(Error)
  expect(request).toHaveBeenCalledTimes(2)
})

it('does not charge after an account switch mid-confirmation', async () => {
  const { service, review, request, verified } = await reviewed()
  request.mockImplementationOnce(async () => {
    verified.mockReturnValue(false)
    return Response.json(checkout)
  })
  expect(await service.pay(job, review)).toBeInstanceOf(Error)
  expect(request).toHaveBeenCalledTimes(2)
  expect(await setup(true).service.pay(job, review)).toBeInstanceOf(Error)
})

it('keeps only the scoped attempt ID after a lost response and requires another review', async () => {
  const store = new Map<string, string>()
  vi.stubGlobal('sessionStorage', {
    getItem: store.get.bind(store),
    setItem: store.set.bind(store),
  })
  const { service, review, request } = await reviewed()
  request
    .mockResolvedValueOnce(Response.json(checkout))
    .mockRejectedValueOnce(new Error('private'))
  expect(await service.pay(job, review)).toMatchObject({
    message: expect.stringContaining('Could not confirm'),
  })
  expect(await service.pay(job, review)).toBeInstanceOf(Error)
  expect(request).toHaveBeenCalledTimes(3)
  expect([...store.values()]).toEqual([review.attemptId])
  expect(await setup().service.load(job, signal)).toMatchObject({
    attemptId: review.attemptId,
  })
  for (const other of [setup(true), setup(false, 'other')]) {
    expect(await other.service.load(job, signal)).not.toMatchObject({
      attemptId: review.attemptId,
    })
  }
})

it('resumes the reserved payment after bank verification without switching cards', async () => {
  const { service, review, request, body } = await reviewed()
  const outcome = { payment_attempt_id: review.attemptId, credits_cents: 0 }
  request.mockResolvedValueOnce(Response.json(checkout)).mockResolvedValueOnce(
    Response.json({
      ...outcome,
      status: 'requires_action',
      client_secret: 'verification',
    })
  )
  expect(await service.pay(job, review)).toMatchObject({
    status: 'requires_action',
    client_secret: 'verification',
  })
  const active = {
    ...preview,
    payment_status: 'requires_action',
    payment_attempt: body,
  }
  request
    .mockResolvedValueOnce(Response.json(active))
    .mockResolvedValueOnce(Response.json({ ...outcome, status: 'processing' }))
  expect(await service.resume(job, review)).toMatchObject({
    status: 'processing',
  })
  expect(request.mock.calls[4][1]?.body).toBe(request.mock.calls[2][1]?.body)
  expect(await service.resume(job, review)).toBeInstanceOf(Error)
  expect(request).toHaveBeenCalledTimes(6)
})

it.each(['declined', 'requires_review', '402'])(
  'starts a fresh review after a definitive payment rejection (%s)',
  async (status) => {
    const { service, review, request } = await reviewed()
    request
      .mockResolvedValueOnce(Response.json(checkout))
      .mockResolvedValueOnce(
        status === '402'
          ? Response.json({ message: 'private' }, { status: 402 })
          : Response.json({
              payment_attempt_id: review.attemptId,
              credits_cents: 0,
              status,
            })
      )
    const result = await service.pay(job, review)
    if (status === '402') expect(result).toBeInstanceOf(Error)
    else expect(result).toMatchObject({ status })
    request.mockImplementationOnce(async (url) =>
      String(url).includes(review.attemptId)
        ? Response.json({ message: 'void' }, { status: 409 })
        : Response.json(checkout)
    )
    const next = await service.review(job, signal)
    expect(request.mock.calls[3][0]).not.toContain(review.attemptId)
    expect(next).toMatchObject({ attemptId: expect.any(String) })
    expect(next).not.toMatchObject({ attemptId: review.attemptId })
  }
)

it('accepts a zero-dollar order without a card or tax calculation', async () => {
  const { service, request, detail } = setup()
  const free = { ...quote, subtotal_cents: 0, total_before_tax_cents: 0 }
  const order = { ...job, quote: free }
  detail.mockResolvedValue(order)
  const freeQuote = async () =>
    Response.json({
      quote: free,
      pricing: {
        ...preview.pricing,
        subtotal_cents: 0,
        tax_cents: 0,
        amount_due_cents: 0,
        total_cents: 0,
        account_balance_adjustment_cents: 0,
      },
    })
  request.mockImplementation(freeQuote)
  const review = await service.review(order, signal)
  if (review instanceof Error) throw review
  request.mockImplementationOnce(freeQuote).mockResolvedValueOnce(
    Response.json({
      status: 'paid',
      payment_attempt_id: review.attemptId,
      credits_cents: 0,
    })
  )
  expect(await service.pay(order, review)).toMatchObject({ status: 'paid' })
  expect(JSON.parse(String(request.mock.calls[2][1]?.body))).toEqual({
    payment_attempt_id: review.attemptId,
    authorized_amount_cents: 0,
    use_credits: false,
  })
})

it('recovers a lost decline via a read-only probe and adopts a concurrent reservation', async () => {
  const { service, review, request, body } = await reviewed()
  request
    .mockResolvedValueOnce(Response.json(checkout))
    .mockRejectedValueOnce(new Error('offline'))
  expect(await service.pay(job, review)).toBeInstanceOf(Error)
  const activeId = crypto.randomUUID()
  request
    .mockResolvedValueOnce(Response.json({ message: 'void' }, { status: 409 }))
    .mockResolvedValueOnce(
      Response.json({
        ...checkout,
        payment_status: 'processing',
        payment_attempt: { ...body, payment_attempt_id: activeId },
      })
    )
  expect(await service.load(job, signal)).toMatchObject({ attemptId: activeId })
  expect(request.mock.calls[3][0]).toContain(review.attemptId)
  expect(request.mock.calls[4][0]).not.toContain(review.attemptId)
  expect(
    request.mock.calls.filter(([, init]) => init?.method === 'POST')
  ).toHaveLength(1)
})
