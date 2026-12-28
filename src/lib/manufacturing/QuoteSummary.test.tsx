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
import { QuotePanel } from '@src/lib/manufacturing/QuotePanel'
import { QuoteSummary } from '@src/lib/manufacturing/QuoteSummary'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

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

const checkout: FactoryQuoteDetail = {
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
    billing_info: { name: 'Private label' },
    created_at: job.created_at,
    card: {
      brand: 'visa',
      last4: '4242',
      fingerprint: 'private-fingerprint',
    },
  },
}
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

it('opens an offer from a waiting job and declines only after explicit confirmation', async () => {
  const account = await projectQuote(undefined, undefined, jobExtensions)
  const offer = { ...checkout.quote, expires_at: '2099-01-01T00:00:00Z' }
  const waiting = { ...detail, quote: offer }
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
    /View quote.*approve and pay on the Zoo website/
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
