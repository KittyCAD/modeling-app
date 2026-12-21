import { CustomIcon } from '@src/components/CustomIcon'
import {
  ApiError,
  type Client,
  type UserOrgInfo,
  type PaymentMethod,
  payments,
} from '@kittycad/lib'
import { useState } from 'react'
import { ActionButton } from '@src/components/ActionButton'
import {
  type AccountProps,
  Link,
  missingCustomer,
  LoadStatus,
  row,
  mutateAccount,
  saveErrorMessage,
  saveUser,
  Section,
  SwitchFace,
  useResource,
  useSharedResource,
} from '@src/lib/account/resources'
import { Invoices, money } from '@src/lib/account/Invoices'
import { areaNotice } from '@src/lib/workspaces/areaNotice'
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

async function usesPrepaidCredits(client: Client) {
  try {
    return (await payments.get_user_bundles({ client })).prepaid
  } catch (error) {
    if (
      error instanceof ApiError &&
      (error.status === 403 || error.status === 404)
    )
      return false
    return Promise.reject(error)
  }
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
  const member = !!org && !admin
  const api = admin ? organization : personal
  const subscription = useResource(token, api.subscription)
  const balance = useResource(token, api.balance)
  const methods = useSharedResource(
    props,
    admin ? 'organizationCards' : 'personalCards',
    api.methods
  )
  const prepaid = useResource(token, org ? undefined : usesPrepaidCredits)
  const plan = subscription.data?.modeling_app
  const canRemoveCard =
    member ||
    (!!plan && (plan.name === 'free' || methods.data?.items.length !== 1))
  const unlimited =
    plan?.zoo_tools_included?.includes('modeling_app') &&
    plan.endpoints_included?.includes('ml')
  const seconds = plan?.monthly_pay_as_you_go_api_credits
  const credits = balance.data
  const monthly = credits?.monthly_api_credits_remaining_monetary_value
  const oneTime = credits?.stable_api_credits_remaining_monetary_value
  const availableCredits =
    monthly != null && oneTime != null ? monthly + oneTime : undefined
  const creditCount =
    credits &&
    credits.monthly_api_credits_remaining != null &&
    credits.stable_api_credits_remaining != null
      ? credits.monthly_api_credits_remaining +
        credits.stable_api_credits_remaining
      : undefined
  const hasCreditsAndCharges =
    (availableCredits ?? 0) > 0 && (credits?.total_due ?? 0) > 0
  const [revision, setRevision] = useState(0)
  const usage = (
    <>
      {user.block_message && <p role="status">{user.block_message}</p>}
      {!org && prepaid.data == null && (
        <LoadStatus {...prepaid} label="billing mode" />
      )}
      {(org || prepaid.data === false) && (
        <Usage
          key={String(user.allow_pay_as_you_go)}
          {...props}
          methods={admin ? undefined : methods.data?.items}
        />
      )}
    </>
  )
  const personalBilling = <Section title="Personal billing">{usage}</Section>
  return (
    <>
      <Section
        title={org ? 'Organization billing' : 'Your plan'}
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
              prepaid.retry()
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
              ? 'Plan changes apply to '
              : 'Only admins can change the plan for '}
            {org.name || 'your organization'}.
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
                {!member && (
                  <Link variant="primary" to="/account?updatePlan=true">
                    Manage plan
                  </Link>
                )}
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
          <section
            aria-label={org ? 'Organization balance' : 'Balance'}
            className={styles.balance}
          >
            {credits ? (
              <>
                <dl className={styles.fields}>
                  <div>
                    <dt>Available credits</dt>
                    <dd className={styles.metric}>{money(availableCredits)}</dd>
                    {creditCount != null && (
                      <dd className="text-xs tabular-nums">
                        {creditCount.toLocaleString(undefined, {
                          maximumSignificantDigits: 15,
                        })}{' '}
                        {creditCount === 1 ? 'API credit' : 'API credits'}
                      </dd>
                    )}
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
                  Recorded charges include unpaid invoices, pending invoice
                  items, and completed usage awaiting invoicing, after credits
                  already applied. Ongoing sessions are not included. This is
                  not a payment confirmation.
                </p>
                {hasCreditsAndCharges && (
                  <div className="text-xs">
                    <p className="font-medium">
                      You still have usage credits available.
                    </p>
                    <p className="text-2">
                      Recorded charges may include earlier usage or unpaid
                      invoices. They do not mean your current credits are
                      exhausted.
                    </p>
                  </div>
                )}
              </>
            ) : (
              <LoadStatus {...balance} label="balance" />
            )}
          </section>
        </div>
        <div className="flex flex-wrap gap-1">
          <Link to="/zoo-pricing">Compare plans</Link>
          {!member && plan && ['plus', 'pro', 'team'].includes(plan.name) && (
            <Link to="/account/downgrade">Cancel subscription</Link>
          )}
        </div>
        {!org && usage}
      </Section>
      {member && personalBilling}
      <Section
        title={
          admin
            ? 'Organization payment methods'
            : member
              ? 'Personal payment methods'
              : 'Payment methods'
        }
        action={
          <Link variant="secondary" to="/account/billing?addPaymentMethod=true">
            Add payment method
          </Link>
        }
      >
        {methods.data ? (
          <Cards
            {...methods.data}
            account={props}
            api={api}
            canRemove={canRemoveCard}
            refresh={methods.refreshAll}
          />
        ) : (
          <LoadStatus {...methods} label="payment methods" />
        )}
        {plan && !canRemoveCard && (
          <p className="text-xs text-2">
            Add another card before removing your only payment method on a paid
            plan.
          </p>
        )}
      </Section>
      <Invoices key={revision} role={org?.role} token={token} />
      {admin && personalBilling}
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
  const [error, setError] = useState<string>()
  const hasCard = props.methods?.some(({ card }) => {
    const expiry = cardExpiry(card)
    return card && (!expiry || expiry.getTime() > Date.now())
  })
  async function change() {
    setSaving(true)
    setError(undefined)
    try {
      if (await saveUser(props, { allow_pay_as_you_go: !enabled }))
        setConfirm(false)
      else
        setError(
          'Could not verify the account response. Reload to check your details.'
        )
    } catch (cause) {
      setError(saveErrorMessage(cause))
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
            setError(undefined)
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
                setError(undefined)
              }}
            >
              Cancel
            </ActionButton>
          </div>
          {error && (
            <p role="alert" className={areaNotice.inlineError}>
              Unable to update usage. {error}
            </p>
          )}
        </div>
      )}
    </div>
  )
}

function Cards({
  items,
  defaultId,
  canRemove,
  account,
  api,
  refresh,
}: {
  items: PaymentMethod[]
  defaultId?: string
  canRemove: boolean
  account: AccountProps
  api: typeof personal
  refresh: () => void
}) {
  const [confirm, setConfirm] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  async function update(id: string, action: 'makeDefault' | 'remove') {
    if (busy || (action === 'remove' && !canRemove)) return
    setBusy(true)
    setError(undefined)
    try {
      if (await mutateAccount(account, (client) => api[action]({ client, id })))
        refresh()
    } catch (cause) {
      setError(
        action === 'remove' &&
          cause instanceof ApiError &&
          cause.status === 400 &&
          cause.body?.message
          ? cause.body.message
          : 'Unable to update payment methods. Refresh to check the current list.'
      )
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
                        disabled={busy || !canRemove}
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
                        disabled={busy || !canRemove}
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
      {error && (
        <p role="alert" className={areaNotice.inlineError}>
          {error}
        </p>
      )}
    </>
  )
}
