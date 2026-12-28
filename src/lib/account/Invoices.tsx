import { type Client, factory, payments, type UserOrgInfo } from '@kittycad/lib'
import { ActionButton } from '@src/components/ActionButton'
import {
  Link,
  missingCustomer,
  LoadStatus,
  Section,
  useResource,
} from '@src/lib/account/resources'
import { useCallback, useState } from 'react'
import styles from './Account.module.css'

export function money(amount?: number, currency = 'USD') {
  if (amount == null || !Number.isFinite(amount)) return 'Unavailable'
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
    }).format(amount)
  } catch {
    return 'Unavailable'
  }
}

type Scope = 'user' | 'org'
function usePages() {
  const [history, setHistory] = useState<string[]>([])
  return {
    cursor: history.at(-1),
    previous: history.length
      ? () => setHistory(history.slice(0, -1))
      : undefined,
    next: (cursor: string) => setHistory([...history, cursor]),
  }
}

function Pager({
  pages,
  cursor,
}: {
  pages: ReturnType<typeof usePages>
  cursor?: string
}) {
  if (!pages.previous && !cursor) return null
  return (
    <div className="flex flex-wrap justify-end gap-1">
      <ActionButton
        Element="button"
        variant="secondary"
        size="sm"
        disabled={!pages.previous}
        onClick={pages.previous}
      >
        Previous invoices
      </ActionButton>
      <ActionButton
        Element="button"
        variant="secondary"
        size="sm"
        disabled={!cursor}
        onClick={() => cursor && pages.next(cursor)}
      >
        Next invoices
      </ActionButton>
    </div>
  )
}

function InvoiceList({ token, scope }: { token: string; scope: Scope }) {
  const pages = usePages()
  const cursor = pages.cursor
  const invoices = useResource(
    token,
    useCallback(
      async (client: Client) => {
        const list =
          scope === 'org'
            ? payments.list_invoices_for_org
            : payments.list_invoices_for_user
        try {
          return await list({ client, limit: 10, page_token: cursor })
        } catch (error) {
          if (missingCustomer(error)) return { items: [], next_page: undefined }
          return Promise.reject(error)
        }
      },
      [scope, cursor]
    )
  )
  const data = invoices.data
  if (!data) return <LoadStatus {...invoices} label="invoices" />
  const { items } = data
  return (
    <>
      {items.length ? (
        <ul className="grid list-none gap-1 p-0">
          {items.map((invoice) => (
            <li key={invoice.id ?? invoice.number} className={styles.entry}>
              <div>
                <p className="font-medium">
                  {invoice.number || invoice.description || 'Invoice'}
                </p>
                <p className="text-xs tabular-nums text-2">
                  {new Date(invoice.created_at).toLocaleDateString()}
                </p>
              </div>
              <div className={styles.invoiceActions}>
                <span
                  className={styles.status}
                  data-status={invoice.refund_status || invoice.status}
                >
                  {invoice.refund_status?.replaceAll('_', ' ') ||
                    invoice.status}
                </span>
                {invoice.url && (
                  <Link to={invoice.url}>
                    {invoice.can_retry_payment ? 'Pay invoice' : 'View'}
                  </Link>
                )}
                {invoice.pdf && <Link to={invoice.pdf}>PDF</Link>}
                <span className="font-medium tabular-nums">
                  {money(invoice.total, invoice.currency)}
                </span>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-2">
          {cursor || data.next_page
            ? 'No invoices on this page.'
            : 'No invoices yet.'}
        </p>
      )}
      <Pager pages={pages} cursor={data.next_page} />
    </>
  )
}

function FactoryInvoices({ token, scope }: { token: string; scope: Scope }) {
  const pages = usePages()
  const cursor = pages.cursor
  const invoices = useResource(
    token,
    useCallback(
      (client: Client) => {
        const list =
          scope === 'org'
            ? factory.list_org_factory_invoices
            : factory.list_user_factory_invoices
        return list({ client, limit: 10, page_token: cursor })
      },
      [scope, cursor]
    )
  )
  const data = invoices.data
  if (!data)
    return invoices.failed ? (
      <LoadStatus {...invoices} label="manufacturing invoices" />
    ) : null
  if (!data.items.length && !cursor && !data.next_page) return null
  return (
    <section aria-label="Manufacturing invoices">
      <h4 className="text-sm font-medium">Manufacturing invoices</h4>
      <ul className="list-none p-0">
        {data.items.map((invoice) => (
          <li className={styles.entry} key={invoice.id}>
            <Link
              to={
                '/account/manufacturing/invoice?' +
                new URLSearchParams({ job: invoice.job_id, scope }).toString()
              }
            >
              {invoice.number}
            </Link>
            <span className="text-2 text-xs tabular-nums">
              {new Date(invoice.issued_at).toLocaleDateString()}
            </span>
            <span className="ml-auto font-medium tabular-nums">
              {money(invoice.total_cents / 100, invoice.currency)}
            </span>
          </li>
        ))}
      </ul>
      <Pager pages={pages} cursor={data.next_page} />
    </section>
  )
}

export function Invoices({
  role,
  token,
}: {
  role?: UserOrgInfo['role']
  token: string
}) {
  const admin = role === 'admin'
  const [scope, setScope] = useState<Scope>(admin ? 'org' : 'user')
  const title = scope === 'org' ? 'Organization invoices' : 'Personal invoices'
  return (
    <Section
      title={role ? title : 'Invoices'}
      action={
        admin && (
          <div
            role="group"
            aria-label="Invoice account"
            className="flex flex-wrap gap-1"
          >
            {(['org', 'user'] as const).map((option) => (
              <ActionButton
                key={option}
                Element="button"
                variant={scope === option ? 'secondary' : 'ghost'}
                size="sm"
                aria-pressed={scope === option}
                onClick={() => setScope(option)}
              >
                {option === 'org' ? 'Organization' : 'Personal'}
              </ActionButton>
            ))}
          </div>
        )
      }
    >
      <InvoiceList key={scope} scope={scope} token={token} />
      <FactoryInvoices key={'factory-' + scope} scope={scope} token={token} />
    </Section>
  )
}
