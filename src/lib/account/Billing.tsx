import { CustomIcon } from '@src/components/CustomIcon'
import {
  type Client,
  type UserOrgInfo,
  type PaymentMethod,
  payments,
} from '@kittycad/lib'
import { useState } from 'react'
import { ActionButton } from '@src/components/ActionButton'
import { createKCClient } from '@src/lib/kcClient'
import {
  type AccountProps,
  Link,
  missingCustomer,
  LoadStatus,
  row,
  saveUser,
  Section,
  SwitchFace,
  useResource,
} from '@src/lib/account/resources'
import { Invoices, money } from '@src/lib/account/Invoices'
import styles from './Account.module.css'

const personal = {
  subscription: (client: Client) => payments.get_user_subscription({ client }),
  balance: (client: Client) =>
    payments.get_payment_balance_for_user({ client, include_total_due: true }),
  methods: (client: Client) =>
    loadMethods(client, payments.list_payment_methods_for_user),
  remove: payments.delete_payment_method_for_user,
  makeDefault: payments.set_default_payment_method_for_user,
}
const organization = {
  subscription: (client: Client) => payments.get_org_subscription({ client }),
  balance: (client: Client) =>
    payments.get_payment_balance_for_org({ client, include_total_due: true }),
  methods: (client: Client) =>
    loadMethods(client, payments.list_payment_methods_for_org),
  remove: payments.delete_payment_method_for_org,
  makeDefault: payments.set_default_payment_method_for_org,
}

async function loadMethods(
  client: Client,
  list: typeof payments.list_payment_methods_for_user
) {
  const items: PaymentMethod[] = []
  let next: string | undefined
  let defaultId: string | undefined
  try {
    do {
      const page = await list({ client, limit: 100, page_token: next })
      items.push(...page.items)
      defaultId ??= page.default_payment_method_id
      next = page.next_page
    } while (next)
  } catch (error) {
    if (!missingCustomer(error)) return Promise.reject(error)
  }
  return { items, defaultId }
}

export function Billing(props: AccountProps & { org?: UserOrgInfo }) {
  const { org, token, user } = props
  const admin = org?.role === 'admin'
  const api = admin ? organization : personal
  const subscription = useResource(token, api.subscription)
  const balance = useResource(token, api.balance)
  const methods = useResource(token, api.methods)
  const plan = subscription.data?.modeling_app
  const unlimited =
    plan?.zoo_tools_included?.includes('modeling_app') &&
    plan.endpoints_included?.includes('ml')
  const seconds = plan?.monthly_pay_as_you_go_api_credits
  const credits = balance.data
  const monthly = credits?.monthly_api_credits_remaining_monetary_value
  const oneTime = credits?.stable_api_credits_remaining_monetary_value
  const [revision, setRevision] = useState(0)
  return (
    <>
      <Section
        title={admin ? 'Organization billing' : 'Your plan'}
        action={
          <ActionButton
            Element="button"
            variant="ghost"
            size="sm"
            iconStart={{ icon: 'arrowRotateRight' }}
            onClick={() => {
              subscription.retry()
              balance.retry()
              methods.retry()
              setRevision((n) => n + 1)
            }}
          >
            Refresh
          </ActionButton>
        }
      >
        {org && (
          <p className="text-2">
            {admin
              ? 'Billing changes apply to ' +
                (org.name || 'your organization') +
                '.'
              : 'Only admins can manage billing for ' +
                (org.name || 'your organization') +
                '. These are your personal billing details.'}
          </p>
        )}
        <div className={styles.overview}>
          {plan ? (
            <div>
              <div className={row}>
                <div>
                  <p className="text-xl font-semibold tracking-tight">
                    {plan.display_name ||
                      plan.name.charAt(0).toUpperCase() + plan.name.slice(1)}
                  </p>
                  <p className="text-2 tabular-nums">
                    {plan.price.type === 'contract'
                      ? 'Custom pricing'
                      : money(plan.price.price) +
                        ' / ' +
                        plan.price.interval +
                        (plan.price.type === 'per_user' ? ' per user' : '')}
                  </p>
                </div>
                <Link variant="primary" to="/account?updatePlan=true">
                  Manage plan
                </Link>
              </div>
              {unlimited ? (
                <p className="pt-2 text-sm text-2">
                  Unlimited Zookeeper reasoning in Zoo Design Studio
                </p>
              ) : seconds != null && seconds > 0 ? (
                <p className="pt-2 text-sm text-2">
                  Up to {Math.round(seconds / 60).toLocaleString()} minutes of
                  Zookeeper reasoning per month, shared with billable API usage.
                </p>
              ) : null}
              {plan.description && (
                <p className="pt-2 text-sm text-2">{plan.description}</p>
              )}
            </div>
          ) : (
            <LoadStatus {...subscription} label="subscription" />
          )}
          <section aria-label="Balance" className={styles.balance}>
            {credits ? (
              <>
                <dl className={styles.fields}>
                  <div>
                    <dt>Available credits</dt>
                    <dd className={styles.metric}>
                      {monthly != null && oneTime != null
                        ? money(monthly + oneTime)
                        : 'Unavailable'}
                    </dd>
                  </div>
                  <div>
                    <dt>Recorded charges</dt>
                    <dd className={styles.charges}>
                      {money(credits.total_due)}
                    </dd>
                  </div>
                  <div>
                    <dt>Monthly credits</dt>
                    <dd className="tabular-nums">{money(monthly)}</dd>
                  </div>
                  <div>
                    <dt>One-time credits</dt>
                    <dd className="tabular-nums">{money(oneTime)}</dd>
                  </div>
                </dl>
                {credits.monthly_api_credits_refresh_at && (
                  <p className="text-xs text-2">
                    Included usage refresh ·{' '}
                    {new Date(
                      credits.monthly_api_credits_refresh_at
                    ).toLocaleString()}
                  </p>
                )}
                <p className="text-xs text-2">
                  Recorded charges include unpaid invoices and completed usage
                  after credits. Ongoing sessions are excluded.
                </p>
              </>
            ) : (
              <LoadStatus {...balance} label="balance" />
            )}
          </section>
        </div>
        {user.block_message && <p role="status">{user.block_message}</p>}
        <div className="flex flex-wrap gap-1">
          <Link to="/zoo-pricing">Compare plans</Link>
          {plan && ['plus', 'pro', 'team'].includes(plan.name) && (
            <Link to="/account/downgrade">Cancel subscription</Link>
          )}
        </div>
        <Usage
          key={String(user.allow_pay_as_you_go)}
          {...props}
          methods={methods.data?.items}
        />
      </Section>
      <Section
        title="Payment methods"
        action={
          <Link variant="secondary" to="/account/billing?addPaymentMethod=true">
            Add payment method
          </Link>
        }
      >
        {methods.data ? (
          <Cards
            {...methods.data}
            token={token}
            api={api}
            plan={plan?.name}
            refresh={methods.retry}
          />
        ) : (
          <LoadStatus {...methods} label="payment methods" />
        )}
      </Section>
      <Invoices key={revision} admin={admin} token={token} />
      <nav aria-label="Billing help" className="flex flex-wrap gap-2">
        <Link to="/zoo-pricing#faq-pricing-billing-payment">Billing FAQs</Link>
        <Link to="/zoo-pricing#faq-pricing">API billing FAQs</Link>
      </nav>
    </>
  )
}

function cardExpiry(card: PaymentMethod['card']) {
  return card?.exp_year && card.exp_month
    ? new Date(card.exp_year, card.exp_month, 1)
    : undefined
}

function Usage(props: AccountProps & { methods?: PaymentMethod[] }) {
  const enabled = !!props.user.allow_pay_as_you_go
  const [confirm, setConfirm] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(false)
  const hasCard = props.methods?.some(({ card }) => {
    const expiry = cardExpiry(card)
    return card && (!expiry || expiry.getTime() > Date.now())
  })
  async function change() {
    setSaving(true)
    setError(false)
    try {
      if (await saveUser(props, { allow_pay_as_you_go: !enabled }))
        setConfirm(false)
      else setError(true)
    } catch {
      setError(true)
    } finally {
      setSaving(false)
    }
  }
  return (
    <div className="grid gap-2">
      <div className={row}>
        <h4 className="text-sm font-medium">Pay-as-you-go usage</h4>
        <ActionButton
          Element="button"
          type="button"
          variant="ghost"
          size="sm"
          role="switch"
          aria-label="Pay-as-you-go usage"
          aria-checked={enabled}
          onClick={() => {
            setConfirm(!confirm)
            setError(false)
          }}
          disabled={saving}
        >
          <SwitchFace enabled={enabled} />
        </ActionButton>
      </div>
      <p className="text-2 text-xs">
        {enabled
          ? 'Additional Zookeeper and API usage is billed after your credits run out.'
          : 'Billable Zookeeper and API usage pauses when your credits run out.'}
      </p>
      {(enabled || confirm) && hasCard === false && (
        <p role="status" className="text-xs">
          Add a valid payment method to continue beyond your credits.
        </p>
      )}
      {confirm && (
        <div className={styles.tile}>
          <p>
            {enabled
              ? 'Turn off additional paid usage? Billable usage will pause when your credits run out.'
              : 'Enable pay-as-you-go? Additional usage beyond your credits will be billed to your payment method.'}
          </p>
          <div className="flex flex-wrap gap-2 pt-3">
            <ActionButton
              Element="button"
              variant="primary"
              disabled={saving}
              onClick={() => void change()}
            >
              {enabled ? 'Turn off' : 'Enable pay-as-you-go'}
            </ActionButton>
            <ActionButton
              Element="button"
              variant="secondary"
              disabled={saving}
              onClick={() => {
                setConfirm(false)
                setError(false)
              }}
            >
              Cancel
            </ActionButton>
          </div>
          {error && (
            <p role="alert">Unable to update usage. Please try again.</p>
          )}
        </div>
      )}
    </div>
  )
}

function Cards({
  items,
  defaultId,
  plan,
  token,
  api,
  refresh,
}: {
  items: PaymentMethod[]
  defaultId?: string
  plan?: string
  token: string
  api: typeof personal
  refresh: () => void
}) {
  const [confirm, setConfirm] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const keepLast = items.length === 1 && plan !== 'free'
  async function update(id: string, action: 'makeDefault' | 'remove') {
    if (busy || (action === 'remove' && (!plan || keepLast))) return
    setBusy(true)
    setError(false)
    try {
      await api[action]({ client: createKCClient(token), id })
      refresh()
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }
  if (!items.length) return <p className="text-2">No saved payment methods.</p>
  return (
    <>
      <ul className="grid list-none gap-1 p-0">
        {items.map(({ id, card, created_at }) => {
          const expiry = cardExpiry(card)
          const expired = expiry && expiry.getTime() <= Date.now()
          return (
            <li className={styles.entry} key={id ?? created_at}>
              <div className={styles.payment}>
                <span className={styles.cardIcon} aria-hidden="true">
                  {card?.brand?.toLowerCase() === 'mastercard' ? (
                    <span className={styles.mastercard} />
                  ) : card?.brand && card.brand.length <= 4 ? (
                    card.brand
                  ) : (
                    <span className="h-2 w-3 rounded-sm bg-current opacity-50" />
                  )}
                </span>
                <div>
                  <p className="font-medium tabular-nums">
                    <span className="capitalize">{card?.brand || 'Card'}</span>{' '}
                    •••• {card?.last4 || 'Unknown'}{' '}
                    {id && id === defaultId && (
                      <span className="rounded-md bg-2 px-2 py-0.5 text-xs text-2">
                        Default
                      </span>
                    )}
                  </p>
                  {expiry && (
                    <p className="text-2 text-xs tabular-nums">
                      {expired ? 'Expired' : 'Expires'}{' '}
                      {String(card?.exp_month).padStart(2, '0')}/
                      {card?.exp_year}
                    </p>
                  )}
                </div>
              </div>
              {id && (
                <div className="ml-auto flex flex-wrap gap-1">
                  {confirm === id ? (
                    <>
                      <ActionButton
                        Element="button"
                        variant="destructive"
                        size="sm"
                        disabled={busy}
                        onClick={() => void update(id, 'remove')}
                      >
                        Confirm removal
                      </ActionButton>
                      <ActionButton
                        Element="button"
                        variant="secondary"
                        size="sm"
                        disabled={busy}
                        onClick={() => setConfirm(undefined)}
                      >
                        Cancel
                      </ActionButton>
                    </>
                  ) : (
                    <>
                      {id !== defaultId && (
                        <ActionButton
                          Element="button"
                          variant="secondary"
                          size="sm"
                          disabled={busy || expired}
                          onClick={() => void update(id, 'makeDefault')}
                        >
                          Make default
                        </ActionButton>
                      )}
                      <ActionButton
                        Element="button"
                        variant="ghost"
                        size="sm"
                        iconOnly
                        title="Remove card"
                        aria-label={'Remove card ending in ' + card?.last4}
                        disabled={busy || !plan || keepLast}
                        onClick={() => setConfirm(id)}
                      >
                        <CustomIcon name="trash" aria-hidden="true" />
                      </ActionButton>
                    </>
                  )}
                </div>
              )}
            </li>
          )
        })}
      </ul>
      {keepLast && plan && (
        <p className="text-xs text-2">
          Add another card before removing your only payment method on a paid
          plan.
        </p>
      )}
      {error && (
        <p role="alert">
          Unable to update payment methods. Refresh to check the current list.
        </p>
      )}
    </>
  )
}
