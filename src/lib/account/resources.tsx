import { areaNotice } from '@src/lib/workspaces/areaNotice'
import { ToggleTrack } from '@src/components/Toggle/Toggle'
import styles from './Account.module.css'
import {
  ApiError,
  users,
  type Client,
  type UpdateUser,
  type UserResponse,
} from '@kittycad/lib'
import { effect } from '@preact/signals-core'
import type { AuthRegistryService } from '@src/lib/auth/registry/contract'
import { createKCClient } from '@src/lib/kcClient'
import { isRecord } from '@src/lib/utils'
import { ActionButton } from '@src/components/ActionButton'
import type { ActionButtonVariant } from '@src/components/actionButtonStyles'
import { withSiteBaseURL } from '@src/lib/withBaseURL'
import { type ReactNode, useCallback, useEffect, useState } from 'react'

export interface AccountProps {
  auth: AuthRegistryService
  user: UserResponse
  token: string
}

// Duplicated Areas keep independent presentation but refresh the same
// account resource after a successful write, even if the writer closed.
const refreshes = new WeakMap<AuthRegistryService, EventTarget>()

export function useSharedResource<T>(
  { auth, token }: AccountProps,
  name: 'consent' | 'personalCards' | 'organizationCards',
  load: (client: Client) => Promise<T>
) {
  const resource = useResource(token, load)
  const { retry } = resource
  useEffect(() => {
    const events = refreshes.get(auth) ?? new EventTarget()
    refreshes.set(auth, events)
    events.addEventListener(name, retry)
    return () => events.removeEventListener(name, retry)
  }, [auth, name, retry])
  return {
    ...resource,
    refreshAll: () => refreshes.get(auth)?.dispatchEvent(new Event(name)),
  }
}

export function useResource<T>(
  token: string,
  load: ((client: Client) => Promise<T>) | undefined
) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<{ data?: T; failed?: boolean }>({})
  useEffect(() => {
    setResult({})
    if (!load) return
    const controller = new AbortController()
    const { signal } = controller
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
  const retry = useCallback(() => setAttempt((n) => n + 1), [])
  return { ...result, retry }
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
    <div
      role="alert"
      className={`flex flex-wrap items-center gap-2 ${areaNotice.inlineError}`}
    >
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
    <span className={styles.switchFace} aria-hidden="true">
      Off <ToggleTrack checked={enabled} /> On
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

type UserPatch = Omit<UpdateUser, 'image' | 'is_onboarded'>

// Each PUT returns a full user. Apply those responses in the order we saved.
const userSaves = new WeakMap<AuthRegistryService, Promise<boolean>>()

// A late 401 from a previous session must not expire the current session.
async function withSession(
  { auth, user, token }: AccountProps,
  run: (signal: AbortSignal) => Promise<boolean>
) {
  const controller = new AbortController()
  const stop = effect(() => {
    if (
      !auth.isLoggedIn.value ||
      auth.user.value?.id !== user.id ||
      auth.token.value !== token
    ) {
      controller.abort()
    }
  })
  try {
    if (controller.signal.aborted) return false
    return await run(controller.signal)
  } catch (error) {
    if (controller.signal.aborted) return false
    return Promise.reject(error)
  } finally {
    stop()
  }
}

export function mutateAccount(
  props: AccountProps,
  write: (client: Client) => Promise<unknown>
) {
  return withSession(props, async (signal) => {
    await write(createKCClient(props.token, undefined, { signal }))
    return !signal.aborted
  })
}

export function saveUser(props: AccountProps, changes: UserPatch) {
  const { auth } = props
  const previous = userSaves.get(auth)
  const pending = withSession(props, (signal) => {
    const save = () => updateUser(props, changes, signal)
    return previous ? previous.then(save, save) : save()
  })
  userSaves.set(auth, pending)
  return pending
}

function isUserResponse(value: unknown): value is UserResponse {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.image === 'string' &&
    typeof value.created_at === 'string' &&
    typeof value.updated_at === 'string' &&
    (value.allow_pay_as_you_go === undefined ||
      typeof value.allow_pay_as_you_go === 'boolean')
  )
}

async function updateUser(
  { auth, user, token }: AccountProps,
  changes: UserPatch,
  signal: AbortSignal
) {
  if (signal.aborted) {
    return false
  }
  // PUT replaces the profile. Read inside the queue so a billing change
  // preserves edits from other Areas and other devices.
  const client = createKCClient(token, undefined, { signal, cache: 'no-store' })
  const current = await users.get_user_self({ client })
  if (signal.aborted || !isUserResponse(current) || current.id !== user.id) {
    return false
  }
  const updated = await users.update_user_self({
    client,
    body: {
      first_name: current.first_name,
      last_name: current.last_name,
      username: current.username,
      company: current.company,
      discord: current.discord,
      github: current.github,
      phone: current.phone,
      image: '', // An empty URL leaves the existing avatar unchanged.
      ...changes,
    },
  })
  if (signal.aborted || !isUserResponse(updated) || updated.id !== user.id) {
    return false
  }
  auth.send({ type: 'User updated', user: updated })
  return true
}

export function saveErrorMessage(error: unknown) {
  if (!(error instanceof ApiError)) {
    return 'Check your connection and reload to verify the saved details.'
  }
  const request = error.request_id ? ` · Request ${error.request_id}` : ''
  const validation =
    [400, 409, 422].includes(error.status) && error.body?.message
  const advice = error.status === 401 ? 'Sign in again.' : 'Try again later.'
  return `${validation || advice} (HTTP ${error.status}${request})`
}

export function missingCustomer(error: unknown) {
  return (
    error instanceof ApiError &&
    error.status === 404 &&
    error.message === 'not found: stripe-customer'
  )
}
