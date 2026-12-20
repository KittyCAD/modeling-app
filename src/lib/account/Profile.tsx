import { CustomIcon } from '@src/components/CustomIcon'
import { type Client, type UserOrgInfo, users } from '@kittycad/lib'
import { useState } from 'react'
import { ActionButton } from '@src/components/ActionButton'
import {
  type AccountProps,
  Link,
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
import { areaNotice } from '@src/lib/workspaces/areaNotice'
import styles from './Account.module.css'

const fields = [
  ['first_name', 'First name', 1, 100],
  ['last_name', 'Last name', 1, 100],
  ['username', 'Username', 3, 32],
  ['phone', 'Phone number', 1, 32],
  ['github', 'GitHub', 1, 39],
  ['discord', 'Discord', 2, 32],
  ['company', 'Company', 1, 200],
] as const

const providers = (client: Client) =>
  users.get_oauth2_providers_for_user({ client })
const consent = (client: Client) =>
  users.user_email_marketing_consent_get({ client })

export function Profile(props: AccountProps & { org?: UserOrgInfo }) {
  const { user, org, token } = props
  const values = { ...user, company: org?.name || user.company }
  const [original, setOriginal] = useState<typeof values>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const methods = useResource(token, providers)
  const displayName =
    [user.first_name, user.last_name].filter(Boolean).join(' ') ||
    user.name ||
    user.username ||
    'Zoo user'
  async function submit(data: FormData) {
    if (busy || !original) {
      return
    }
    setError(undefined)
    const edits: Partial<Record<(typeof fields)[number][0], string>> = {}
    for (const [key] of fields) {
      const input = data.get(key)
      if (typeof input !== 'string') {
        continue
      }
      const value = input.trim()
      if (value !== (original[key] ?? '').trim()) {
        edits[key] = value
      }
    }
    if (!Object.keys(edits).length) {
      setOriginal(undefined)
      return
    }
    setBusy(true)
    try {
      if (await saveUser(props, edits)) {
        setOriginal(undefined)
      } else {
        setError(
          'Could not verify the account response. Reload to check your details.'
        )
      }
    } catch (cause) {
      setError(saveErrorMessage(cause))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <section aria-label="Account details" className={styles.section}>
        <div className={styles.profileHeader}>
          <div className={styles.identity}>
            {user.image ? (
              <img
                className="size-16 shrink-0 rounded-full object-cover"
                src={user.image}
                alt=""
              />
            ) : (
              <span
                aria-hidden="true"
                className="grid size-16 shrink-0 place-items-center rounded-full bg-2 text-xl font-medium"
              >
                {displayName[0].toUpperCase()}
              </span>
            )}
            <div className="min-w-0">
              <h3 className="text-xl font-medium tracking-tight">
                {displayName}
              </h3>
              <p className="text-2">{user.email}</p>
            </div>
          </div>
          {!original && (
            <ActionButton
              Element="button"
              variant="secondary"
              onClick={() => setOriginal(values)}
            >
              Edit details
            </ActionButton>
          )}
        </div>
        {original ? (
          <form
            aria-label="Account details"
            className={styles.section}
            onSubmit={(event) => {
              event.preventDefault()
              void submit(new FormData(event.currentTarget))
            }}
          >
            <fieldset className={styles.fields} disabled={busy}>
              {fields.map(([key, label, min, max]) => (
                <label key={key}>
                  {label}
                  <input
                    type={key === 'phone' ? 'tel' : 'text'}
                    name={key}
                    minLength={min}
                    maxLength={max}
                    defaultValue={original[key]}
                    disabled={key === 'company' && !!org}
                  />
                </label>
              ))}
            </fieldset>
            {error && (
              <p role="alert" className={areaNotice.inlineError}>
                Could not save your profile. {error}
              </p>
            )}
            <div className={styles.formActions}>
              <ActionButton
                Element="button"
                variant="primary"
                type="submit"
                disabled={busy}
              >
                {busy ? 'Saving…' : 'Save changes'}
              </ActionButton>
              <ActionButton
                Element="button"
                variant="secondary"
                type="button"
                disabled={busy}
                onClick={() => {
                  setOriginal(undefined)
                  setError(undefined)
                }}
              >
                Cancel
              </ActionButton>
            </div>
          </form>
        ) : (
          <dl className={styles.fields}>
            {fields
              .filter(([key]) => values[key]?.trim())
              .map(([key, label]) => (
                <div key={key}>
                  <dt>{label}</dt>
                  <dd>{values[key]}</dd>
                </div>
              ))}
          </dl>
        )}
        <div className="grid gap-1 text-xs text-2">
          {org && (
            <div className={row}>
              <span>
                {org.name && <>{org.name} · </>}
                {org.role === 'admin' ? 'Administrator' : 'Member'}
              </span>
              <Link to="/account/organization">Organization settings</Link>
            </div>
          )}
          {methods.data ? (
            <p className="text-2">
              Sign-in methods ·{' '}
              {[
                'Email',
                ...methods.data.map((method) =>
                  method === 'github'
                    ? 'GitHub'
                    : method === 'saml'
                      ? 'SAML'
                      : method.charAt(0).toUpperCase() +
                        method.slice(1).replace('_', ' ')
                ),
              ].join(', ')}
            </p>
          ) : (
            <LoadStatus {...methods} label="sign-in methods" />
          )}
        </div>
      </section>
      <Preferences {...props} />
      <details className={styles.deletion} open={!!user.deletion_scheduled}>
        <summary>
          <CustomIcon name="caretDown" aria-hidden="true" className="size-3" />
          Delete account
        </summary>
        <p className="text-2">
          {user.deletion_scheduled
            ? 'Your account is scheduled for deletion.'
            : 'Review what will be removed before deleting your Zoo account.'}
        </p>
        <div>
          <Link to="/account#delete-account" variant="secondary">
            Review account deletion
          </Link>
        </div>
      </details>
    </>
  )
}

function Preferences(props: AccountProps) {
  const preference = useSharedResource(props, 'consent', consent)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState(false)
  const state = preference.data
  const waiting = state?.status === 'pending'
  const requested = Date.parse(state?.requested_at ?? '')
  const expired =
    waiting &&
    (!Number.isFinite(requested) ||
      Date.now() - requested >= 72 * 60 * 60 * 1000)
  async function change(enable: boolean) {
    setPending(true)
    setError(false)
    try {
      const saved = await mutateAccount(props, (client) =>
        enable
          ? users.user_email_marketing_consent_request_post({ client })
          : users.user_email_marketing_consent_decline_post({ client })
      )
      if (saved) preference.refreshAll()
    } catch {
      setError(true)
    } finally {
      setPending(false)
    }
  }
  return (
    <Section title="Notification preferences">
      {state ? (
        <>
          <label className={styles.preference}>
            <span>Receive product updates and release notes by email</span>
            <input
              type="checkbox"
              className="sr-only"
              disabled={pending}
              checked={state.is_subscribed || waiting}
              onChange={(event) => void change(event.target.checked)}
            />
            <SwitchFace enabled={state.is_subscribed || waiting} />
          </label>
          {waiting && (
            <div className={row}>
              <p role="status" className="text-2">
                {expired
                  ? 'Confirmation expired.'
                  : 'Confirmation pending. Check your inbox.'}
              </p>
              {expired && (
                <ActionButton
                  Element="button"
                  variant="secondary"
                  size="sm"
                  disabled={pending}
                  onClick={() => void change(true)}
                >
                  Resend confirmation
                </ActionButton>
              )}
            </div>
          )}
          {error && (
            <p role="alert" className={areaNotice.inlineError}>
              Unable to update email preferences. Try again.
            </p>
          )}
        </>
      ) : (
        <LoadStatus {...preference} label="email preferences" />
      )}
    </Section>
  )
}
