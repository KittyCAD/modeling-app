import {
  Client,
  type FactoryCustomerJobDetail,
  type FactoryQuoteDetail,
} from '@kittycad/lib'
import { expect, it, vi } from 'vitest'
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
function setup(org = false) {
  const lifetime = new AbortController()
  const request = vi.fn<typeof fetch>(async () => Response.json(preview))
  const detail = vi.fn(async () => job)
  const verified = vi.fn(() => true)
  const service = createQuoteService({
    userId: 'user',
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

it('shares a preview across panes without caching the website purchase ID', async () => {
  const { service, request } = setup()
  const load = () => service.load(job, new AbortController().signal)
  const [a, b] = await Promise.all([load(), load()])
  expect(a).toEqual(preview)
  expect(b).toEqual(a)
  expect(request.mock.calls[0][0]).toEqual(request.mock.calls[1][0])
  const url = new URL(String(request.mock.calls[0][0]))
  expect(url.pathname).toBe('/user/factory/jobs/job/quotes/offer')
  expect(url.searchParams.get('use_credits')).toBe('false')
  expect(url.searchParams.get('payment_attempt_id')).toBeTruthy()
  const id = crypto.randomUUID()
  request.mockResolvedValueOnce(
    Response.json({
      ...preview,
      payment_attempt: { payment_attempt_id: id, authorized_amount_cents: 100 },
    })
  )
  expect(await load()).toMatchObject({
    payment_attempt: { payment_attempt_id: id },
  })
  await load()
  expect(request.mock.calls[3][0]).toEqual(request.mock.calls[0][0])
})

it('rechecks the job and allows one org decline across panes', async () => {
  const { service, request, detail } = setup(true)
  request
    .mockResolvedValueOnce(Response.json(preview))
    .mockResolvedValueOnce(Response.json({ id: 'job', status: 'canceled' }))
  const declining = service.decline(job)
  expect(service.isDeclining(job.job.id)).toBe(true)
  expect(await service.decline(job)).toBeInstanceOf(Error)
  expect(await declining).toBeUndefined()
  expect(service.isDeclining(job.job.id)).toBe(false)
  expect(detail).toHaveBeenCalledOnce()
  expect(
    request.mock.calls.map(([url]) => new URL(String(url)).pathname)
  ).toEqual([
    '/org/factory/jobs/job/quotes/offer',
    '/org/factory/jobs/job/quotes/offer/decline',
  ])
})

it('declines other jobs while one job is still being checked', async () => {
  const { service, request, detail } = setup()
  const pending = Promise.withResolvers<FactoryCustomerJobDetail>()
  const other = { ...job, job: { ...job.job, id: 'other' } }
  detail.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(other)
  request
    .mockResolvedValueOnce(Response.json(preview))
    .mockResolvedValueOnce(Response.json({ id: 'other', status: 'canceled' }))

  const declining = service.decline(job)
  expect(await service.decline(other)).toBeUndefined()
  expect(service.isDeclining(other.job.id)).toBe(false)
  expect(await service.decline(job)).toBeInstanceOf(Error)
  expect(detail).toHaveBeenCalledTimes(2)
  pending.reject(new Error('Unavailable'))
  expect(await declining).toBeInstanceOf(Error)
  expect(service.isDeclining(job.job.id)).toBe(false)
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
  [409, 'This quote has expired. Request a renewed quote before paying.'],
  [402, 'Set up billing before checking out this quote.'],
])(
  'can decline an expired current quote when checkout returns %i',
  async (status, message) => {
    const { service, request, detail } = setup()
    const expired = {
      ...job,
      quote: { ...quote, expires_at: '2001-01-01T00:00:00Z' },
    }
    detail.mockResolvedValue(expired)
    request
      .mockResolvedValueOnce(Response.json({ message }, { status }))
      .mockResolvedValueOnce(
        Response.json({ id: job.job.id, status: 'canceled' })
      )
    expect(await service.decline(expired)).toBeUndefined()
    expect(request.mock.calls[1][0]).toContain('/quotes/offer/decline')
  }
)

it('does not bypass other checkout conflicts after expiry', async () => {
  const { service, request, detail } = setup()
  const expired = {
    ...job,
    quote: { ...quote, expires_at: '2001-01-01T00:00:00Z' },
  }
  detail.mockResolvedValue(expired)
  request.mockResolvedValueOnce(
    Response.json(
      { message: 'This quote is no longer available.' },
      { status: 409 }
    )
  )
  expect(await service.decline(expired)).toBeInstanceOf(Error)
  expect(request).toHaveBeenCalledOnce()
})

it.each([
  { quote: { ...quote, expires_at: 'invalid' } },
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
