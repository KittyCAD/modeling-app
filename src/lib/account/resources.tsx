import styles from './Account.module.css'
import {
  ApiError,
  type Client,
  type UpdateUser,
  type UserResponse,
  users,
} from '@kittycad/lib'
import type { AuthRegistryService } from '@src/lib/auth/registry/contract'
import { createKCClient } from '@src/lib/kcClient'
import { ActionButton } from '@src/components/ActionButton'
import type { ActionButtonVariant } from '@src/components/actionButtonStyles'
import { withSiteBaseURL } from '@src/lib/withBaseURL'
import { type ReactNode, useEffect, useState } from 'react'

export interface AccountProps {
  auth: AuthRegistryService
  user: UserResponse
  token: string
}

export function useResource<T>(
  token: string,
  load: (client: Client) => Promise<T>
) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<{ data?: T; failed?: boolean }>({})
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setResult({})
    const client = createKCClient(token, undefined, {
      signal,
      cache: 'no-store',
    })
    void load(client).then(
      (data) => {
        if (!signal.aborted) setResult({ data })
      },
      () => {
        if (!signal.aborted) setResult({ failed: true })
      }
    )
    return () => controller.abort()
  }, [token, load, attempt])
  return { ...result, retry: () => setAttempt((n) => n + 1) }
}

export function LoadStatus({
  label,
  failed,
  retry,
}: {
  label: string
  failed?: boolean
  retry: () => void
}) {
  return failed ? (
    <div role="alert" className="flex flex-wrap items-center gap-2">
      Unable to load {label}.{' '}
      <ActionButton Element="button" variant="secondary" onClick={retry}>
        Try again
      </ActionButton>
    </div>
  ) : (
    <p role="status" className="m-0 text-2">
      Loading {label}…
    </p>
  )
}

export function SwitchFace({ enabled }: { enabled: boolean }) {
  return (
    <span
      className={styles.switchFace}
      aria-hidden="true"
      data-enabled={enabled}
    >
      Off <span /> On
    </span>
  )
}

export const row = 'flex flex-wrap items-center justify-between gap-x-4 gap-y-2'
export function Section({
  title,
  action,
  children,
}: {
  title: string
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <section aria-label={title} className={styles.section}>
      <div className={row}>
        <h3 className="m-0 text-sm font-semibold tracking-tight">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  )
}
export function Link({
  to,
  children,
  variant,
}: {
  to: string
  children: ReactNode
  variant?: ActionButtonVariant
}) {
  const href = to.startsWith('/') ? withSiteBaseURL(to) : to
  if (!/^https?:\/\//i.test(href)) return null
  return (
    <ActionButton
      Element="externalLink"
      to={href}
      rel="noopener noreferrer"
      variant={variant ?? 'ghost'}
      size={variant ? 'md' : 'sm'}
      iconEnd={{ icon: 'link' }}
    >
      {children}
    </ActionButton>
  )
}

// Profile and usage share a full PUT. Read the latest user only after the previous save settles.
const userSaves = new WeakMap<AuthRegistryService, Promise<boolean>>()

export function saveUser(props: AccountProps, changes: Partial<UpdateUser>) {
  const previous = userSaves.get(props.auth)
  const save = () => updateUser(props, changes)
  const pending = previous ? previous.then(save, save) : save()
  userSaves.set(props.auth, pending)
  return pending
}

async function updateUser(
  { auth, user, token }: AccountProps,
  changes: Partial<UpdateUser>
) {
  const current = auth.user.peek()
  if (
    !auth.isLoggedIn.peek() ||
    !current ||
    current.id !== user.id ||
    auth.token.peek() !== token
  )
    return false
  const {
    first_name,
    last_name,
    username,
    company,
    phone,
    github,
    discord,
    image,
    allow_pay_as_you_go,
  } = current
  const updated = await users.update_user_self({
    client: createKCClient(token),
    body: {
      first_name,
      last_name,
      username,
      company,
      phone,
      github,
      discord,
      image,
      allow_pay_as_you_go,
      ...changes,
    },
  })
  if (auth.token.peek() !== token || updated.id !== user.id) return false
  auth.send({ type: 'User updated', user: updated })
  return true
}

export function missingCustomer(error: unknown) {
  return (
    error instanceof ApiError &&
    error.status === 404 &&
    error.message === 'not found: stripe-customer'
  )
}
