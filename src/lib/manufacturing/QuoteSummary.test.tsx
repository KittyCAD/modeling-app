import type {
  FactoryCustomerJobDetail,
  FactoryQuoteDetail,
} from '@kittycad/lib'
import {
  job,
  clickButton,
  jobExtensions,
  manufacturingList,
  projectQuote,
} from '@src/lib/manufacturing/FactoryAreaFixtures'
import type { QuotePreview } from '@src/lib/manufacturing/quote'
import { QuotePanel } from '@src/lib/manufacturing/QuotePanel'
import { QuoteSummary } from '@src/lib/manufacturing/QuoteSummary'
import { verifyCard } from '@src/lib/manufacturing/verifyCard'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

vi.mock('@src/lib/manufacturing/verifyCard', () => ({ verifyCard: vi.fn() }))

const quote = {
  id: 'offer',
  job_version_id: 'quoted',
  published_at: job.updated_at,
  expires_at: '2026-03-19T12:00:00Z',
  delivery_estimate: '3 weeks',
  is_expedited: true,
  shipping_cents: 500,
  subtotal_cents: 1000,
  total_before_tax_cents: 1500,
}
const detail = {
  job: { ...job, status: 'waiting_on_customer', current_version_id: 'quoted' },
  is_expedited: true,
  quote,
  shipping_info: {
    postal: { street1: '1 Test Way', city: 'Test', state: 'CA', country: 'US' },
  },
  current_version: {
    id: 'quoted',
    created_at: job.updated_at,
    specs: '',
    file_names: ['base.step'],
    files: [],
    submitted_inputs: {
      parts: [
        {
          path: 'base.step',
          quantity: 3,
          material: 'Aluminum',
          finish: 'Anodized',
          dependencies: [],
          supporting_files: [],
          project_version_id: 'source',
        },
      ],
    },
  },
} satisfies FactoryCustomerJobDetail

const checkout = {
  quote: {
    ...quote,
    quote_lines: [
      {
        path: 'base.step',
        quantity: 3,
        status: 'priced',
        price_per_part_cents: 333,
        subtotal_cents: 1000,
      },
      {
        path: 'cap.step',
        quantity: 1,
        status: 'not_quoted',
        reason: 'Unsupported finish',
      },
    ],
  },
  pricing: {
    quote_id: quote.id,
    currency: 'usd',
    subtotal_cents: 1000,
    shipping_cents: 500,
    available_credits_cents: 200,
    credits_applied_cents: 200,
    tax_cents: 100,
    total_cents: 1400,
    account_balance_adjustment_cents: -50,
    amount_due_cents: 1350,
  },
  default_payment_method: {
    type: 'card',
    id: 'default-card',
    billing_info: { name: 'Private label' },
    created_at: job.created_at,
    card: {
      brand: 'visa',
      exp_month: 12,
      exp_year: 2099,
      last4: '4242',
      fingerprint: 'private-fingerprint',
    },
  },
} satisfies FactoryQuoteDetail

it('shows exact published line and billing amounts, delivery and only the masked default card', () => {
  render(
    <QuoteSummary
      detail={detail}
      checkout={checkout}
      owner="Workshop"
      expired={false}
    />
  )
  const parts = screen.getByRole('list', { name: 'Quoted parts' })
  expect(parts).toHaveTextContent('Quantity: 3')
  expect(parts).toHaveTextContent('Aluminum · Anodized')
  expect(parts).toHaveTextContent('$3.33')
  expect(parts).toHaveTextContent('$10.00')
  expect(parts).toHaveTextContent('Not quoted: Unsupported finish')
  const summary = screen.getByRole('region', { name: 'Quote details' })
  expect(summary).toHaveTextContent('1 Test Way')
  expect(summary).toHaveTextContent('3 weeks')
  expect(summary).toHaveTextContent(/Expedited shipping\s*\$5\.00/)
  expect(summary).toHaveTextContent(/Zoo credits applied\s*-\$2\.00/)
  expect(summary).toHaveTextContent(/Account balance adjustment\s*-\$0\.50/)
  expect(summary).toHaveTextContent(/Amount due\s*\$13\.50/)
  expect(summary).toHaveTextContent('Workshop')
  expect(summary).toHaveTextContent('Visa •••• 4242')
  expect(summary).not.toHaveTextContent(/private/i)
})

it('keeps a legacy offer readable without substituting the current files or assuming a final amount', () => {
  render(
    <QuoteSummary
      detail={{
        ...detail,
        quote: { ...quote, job_version_id: 'earlier', part_quantity: 12 },
      }}
      checkout={undefined}
      owner="Workshop"
      expired
    />
  )
  expect(screen.getByText('Expired on')).toBeVisible()
  expect(screen.getByText('earlier')).toBeVisible()
  expect(screen.getByText('12')).toBeVisible()
  expect(screen.getByText('Total before tax')).toBeVisible()
  expect(screen.getByText('$15.00')).toBeVisible()
  expect(
    screen.queryByText(/base\.step|Aluminum|Amount due|Default card/)
  ).toBeNull()
})

const offer = { ...checkout.quote, expires_at: '2099-01-01T00:00:00Z' }
const waiting = { ...detail, quote: offer }

it('opens an offer from a waiting job and declines only after explicit confirmation', async () => {
  const account = await projectQuote(undefined, undefined, jobExtensions)
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ items: [waiting.job] }))
  vi.stubGlobal('fetch', request)
  await account.refresh()
  vi.spyOn(account, 'refresh').mockResolvedValue(undefined)
  const read = vi.spyOn(account, 'detail').mockResolvedValue(waiting)
  const load = vi.spyOn(account.quotes, 'load').mockResolvedValue({
    detail: { ...checkout, quote: offer },
    attemptId: 'preview',
  })
  const decline = vi
    .spyOn(account.quotes, 'decline')
    .mockResolvedValue(undefined)
  render(manufacturingList())
  expect(read).not.toHaveBeenCalled()
  clickButton(/Job c2965d7f/)
  await screen.findByRole('button', { name: 'View quote' })
  expect(load).not.toHaveBeenCalled()
  clickButton('View quote')
  await screen.findByRole('button', { name: 'Decline quote' })
  expect(
    screen
      .getByRole('link', { name: 'Review and pay on website' })
      .getAttribute('href')
  ).toContain(
    '/account/manufacturing?job=' + job.id + '&quote=true#manufacturing-quote'
  )
  clickButton('Decline quote')
  await screen.findByRole('dialog', { name: 'Decline quote and cancel job?' })
  clickButton('Keep job')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(decline).not.toHaveBeenCalled()
  expect(request).toHaveBeenCalledTimes(1)
  clickButton('Decline quote')
  read.mockResolvedValue({
    ...waiting,
    job: { ...waiting.job, status: 'canceled' },
    quote: undefined,
  })
  clickButton('Decline quote and cancel job')
  await screen.findByText('Quote declined. This job is canceled.')
  expect(decline).toHaveBeenCalledExactlyOnceWith(waiting)
})

it('keeps an expired quote readable without letting the customer decline it', async () => {
  const account = await projectQuote()
  vi.stubGlobal('fetch', vi.fn())
  vi.spyOn(account.quotes, 'load').mockResolvedValue({
    detail: checkout,
    attemptId: 'preview',
  })
  render(<QuotePanel account={account} job={detail} back={vi.fn()} />)
  await screen.findByText('Amount due')
  expect(screen.getByText(/This quote has expired/)).toBeVisible()
  expect(screen.getByRole('link', { name: 'View on website' })).toBeVisible()
  expect(
    screen.queryByRole('link', { name: 'Review and pay on website' })
  ).toBeNull()
  expect(screen.queryByRole('button', { name: 'Decline quote' })).toBeNull()
  expect(screen.queryByText(/4242/)).toBeNull()
  expect(fetch).not.toHaveBeenCalled()
})

it.each(['canceled', 'in_production'])(
  'does not offer renewal for a %s job',
  async (status) => {
    const account = await projectQuote()
    const load = vi
      .spyOn(account.quotes, 'load')
      .mockResolvedValue(new Error('Unavailable'))
    render(
      <QuotePanel
        account={account}
        job={{ ...detail, job: { ...detail.job, status } }}
        back={vi.fn()}
      />
    )
    if (status === 'canceled') {
      expect(load).not.toHaveBeenCalled()
      expect(screen.getByText('This job is canceled.')).toBeVisible()
    } else await screen.findByText('Unavailable')
    expect(screen.queryByText(/updated quote/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Decline quote' })).toBeNull()
  }
)

const paid = {
  payment_attempt_id: '09e922b1-eb23-4ae6-99e7-be8a14323a53',
  credits_cents: 0,
  status: 'paid',
} as const

async function openPayment(processing = false) {
  vi.stubGlobal('fetch', vi.fn())
  vi.mocked(verifyCard).mockReset()
  const account = await projectQuote()
  vi.spyOn(account, 'refresh').mockResolvedValue(undefined)
  const preview: QuotePreview = {
    attemptId: paid.payment_attempt_id,
    detail: {
      ...checkout,
      quote: offer,
      pricing: {
        ...checkout.pricing,
        credits_applied_cents: 0,
        total_cents: 1600,
        amount_due_cents: 1550,
        tax_calculation_id: 'tax',
      },
      payment_status: processing ? 'processing' : undefined,
      payment_attempt: processing
        ? {
            authorized_amount_cents: 1550,
            expected_payment_method_id: checkout.default_payment_method.id,
            payment_attempt_id: paid.payment_attempt_id,
            tax_calculation_id: 'tax',
            use_credits: false,
          }
        : undefined,
    },
  }
  vi.spyOn(account.quotes, 'load').mockResolvedValue(preview)
  const review = vi.spyOn(account.quotes, 'review').mockResolvedValue(preview)
  const pay = vi.spyOn(account.quotes, 'pay').mockResolvedValue(paid)
  const resume = vi.spyOn(account.quotes, 'resume').mockResolvedValue(paid)
  const back = vi.fn()
  render(<QuotePanel account={account} job={waiting} back={back} />)
  await screen.findByRole('button', {
    name: processing ? 'Check payment status' : 'Review and pay',
  })
  return { preview, review, pay, resume, back }
}

it('charges only after explicit acceptance, even after canceling and reopening review', async () => {
  const { preview, review, pay, back } = await openPayment()
  const reviewed = {
    ...preview,
    detail: {
      ...preview.detail,
      pricing: {
        ...preview.detail.pricing,
        account_balance_adjustment_cents: 0,
        amount_due_cents: 1600,
      },
    },
  }
  review.mockResolvedValueOnce(preview).mockResolvedValueOnce(reviewed)
  clickButton('Review and pay')
  await screen.findByRole('button', { name: 'Accept quote and pay' })
  clickButton('Cancel')
  clickButton('Review and pay')
  await screen.findByRole('button', { name: 'Accept quote and pay' })
  expect(
    screen.getByRole('region', { name: 'Quote details' })
  ).toHaveTextContent(/Amount due\s*\$16\.00/)
  expect(pay).not.toHaveBeenCalled()
  expect(back).not.toHaveBeenCalled()
  clickButton('Accept quote and pay')
  await waitFor(() =>
    expect(back).toHaveBeenCalledExactlyOnceWith('Quote accepted')
  )
  expect(pay).toHaveBeenCalledExactlyOnceWith(waiting, reviewed)
})

it('checks a pending payment without starting another purchase', async () => {
  const { preview, pay, resume, back } = await openPayment(true)
  expect(screen.queryByRole('button', { name: 'Review and pay' })).toBeNull()
  expect(resume).not.toHaveBeenCalled()
  clickButton('Check payment status')
  await waitFor(() =>
    expect(back).toHaveBeenCalledExactlyOnceWith('Quote accepted')
  )
  expect(resume).toHaveBeenCalledExactlyOnceWith(waiting, preview)
  expect(pay).not.toHaveBeenCalled()
})

it('waits for explicit verification and resumes the same attempt only after success', async () => {
  const { pay, resume, back } = await openPayment()
  pay.mockResolvedValue({
    ...paid,
    status: 'requires_action',
    client_secret: 'test-challenge',
  })
  vi.mocked(verifyCard).mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  clickButton('Review and pay')
  await screen.findByRole('button', { name: 'Accept quote and pay' })
  clickButton('Accept quote and pay')
  await screen.findByRole('button', { name: 'Verify card payment' })
  expect(verifyCard).not.toHaveBeenCalled()
  clickButton('Verify card payment')
  await screen.findByRole('alert')
  expect(verifyCard).toHaveBeenCalledExactlyOnceWith(
    'test-challenge',
    expect.any(AbortSignal)
  )
  expect(resume).not.toHaveBeenCalled()
  expect(back).not.toHaveBeenCalled()
  clickButton('Verify card payment')
  await waitFor(() =>
    expect(back).toHaveBeenCalledExactlyOnceWith('Quote accepted')
  )
  expect(verifyCard).toHaveBeenCalledTimes(2)
  expect(pay).toHaveBeenCalledTimes(1)
  expect(resume).toHaveBeenCalledExactlyOnceWith(
    waiting,
    expect.objectContaining({ attemptId: paid.payment_attempt_id })
  )
})

it('hands an active payment back to the same job on the website without offering a second checkout', async () => {
  const account = await projectQuote()
  const waiting = {
    ...detail,
    quote: { ...detail.quote, expires_at: '2099-01-01T00:00:00Z' },
  }
  vi.spyOn(account.quotes, 'load').mockResolvedValue({
    attemptId: 'pending',
    detail: {
      ...checkout,
      quote: waiting.quote,
      payment_status: 'processing',
      payment_attempt: {
        payment_attempt_id: 'pending',
        authorized_amount_cents: 1350,
        use_credits: false,
      },
    },
  })
  render(<QuotePanel account={account} job={waiting} back={vi.fn()} />)
  const link = await screen.findByRole('link', {
    name: 'Continue payment on website',
  })
  expect(link.getAttribute('href')).toContain(
    '/account/manufacturing?job=' + job.id + '&quote=true#manufacturing-quote'
  )
  expect(screen.queryByRole('button', { name: 'Decline quote' })).toBeNull()
  expect(
    screen.queryByRole('link', { name: 'Review and pay on website' })
  ).toBeNull()
})

it('explains the next step while a submitted job is being quoted', async () => {
  const account = await projectQuote(undefined, undefined, jobExtensions)
  const pending = { ...job, status: 'quoting' }
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ items: [pending] }))
  )
  await account.refresh()
  vi.spyOn(account, 'detail').mockResolvedValue({
    job: pending,
    is_expedited: false,
  })
  render(manufacturingList())
  clickButton(/Job c2965d7f/)
  clickButton('View Job Details')
  expect(await screen.findByText(/When your quote is ready/)).toHaveTextContent(
    /View quote.*approve and pay here or on the Zoo website/
  )
  expect(
    screen.queryByRole('link', { name: 'Review and pay on website' })
  ).toBeNull()
})

it('checks the quote again after website checkout and stops offering payment and decline', async () => {
  const account = await projectQuote()
  const offer = { ...checkout.quote, expires_at: '2099-01-01T00:00:00Z' }
  const waiting = { ...detail, quote: offer }
  vi.spyOn(account, 'refresh').mockResolvedValue(undefined)
  const load = vi.spyOn(account.quotes, 'load').mockResolvedValue({
    detail: { ...checkout, quote: offer },
    attemptId: 'preview',
  })
  render(<QuotePanel account={account} job={waiting} back={vi.fn()} />)
  await screen.findByRole('link', { name: 'Review and pay on website' })
  load.mockResolvedValue({
    detail: { ...checkout, quote: offer, payment_status: 'paid' },
    attemptId: 'preview',
  })
  fireEvent.focus(window)
  await screen.findByText('Quote accepted')
  expect(
    screen.queryByRole('link', { name: 'Review and pay on website' })
  ).toBeNull()
  expect(screen.queryByRole('button', { name: 'Decline quote' })).toBeNull()
})
