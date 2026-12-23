import {
  api_calls,
  api_tokens,
  type ApiCallWithPriceResultsPage,
  type ApiToken,
} from '@kittycad/lib'
import { signal } from '@preact/signals-core'
import { routerService } from '@src/registry/contracts/router'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import { useSignals } from '@preact/signals-react/runtime'
import { useEffect, useRef, useState, type ComponentType } from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import { Logo } from '@src/components/Logo'
import {
  tokenSessionService,
  type TokenFlow,
  type TokenPlacement,
  type TokenSession,
} from '@src/lib/apiAccount/registry/tokenSession'
import { receivesShortcut } from '@src/lib/apiAccount/placement'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { collectApiPages } from '@src/lib/apiPagination'
import { authService } from '@src/lib/auth/registry/contract'
import { useApp } from '@src/lib/boot'
import { createKCClient } from '@src/lib/kcClient'
import { reportRejection } from '@src/lib/trap'
import { areaNotice } from '@src/lib/workspaces/areaNotice'
import styles from './Tokens.module.css'

const tokensIntro =
  'A token is a private key that lets another app use your Zoo account.'
const usageIntro =
  'Requests made using your Zoo account, including background activity.'

function AccountArea({
  Content,
  intro,
  placement,
}: {
  intro: string
  placement?: TokenPlacement
  Content: ComponentType<{ token: string; placement?: TokenPlacement }>
}) {
  useSignals()
  const auth = useApp().registry.required(authService)
  const user = auth.user.value
  return user ? (
    <Content key={user.id} token={auth.token.value} placement={placement} />
  ) : (
    <p className={areaNotice.info}>{intro} Sign in to manage this account.</p>
  )
}

export function ApiTokens({ placement }: { placement?: TokenPlacement }) {
  return (
    <AccountArea
      Content={TokenPanel}
      intro={tokensIntro}
      placement={placement}
    />
  )
}

function TokenPanel({
  token,
  placement,
}: {
  token: string
  placement?: TokenPlacement
}) {
  useSignals()
  const { registry } = useApp()
  const router = registry.required(routerService)
  const { search, state, key } = router.location.value
  const target = receivesShortcut(placement, 'api.tokens')
  const startCreating =
    target && new URLSearchParams(search).get('action') === 'new-token'
  useEffect(() => {
    if (!startCreating) return
    const location = router.location.peek()
    if (location.key !== key) return
    const params = new URLSearchParams(location.search)
    params.delete('action')
    const nextState = { ...location.state }
    if (nextState.revealArea?.areaId === 'api.tokens')
      delete nextState.revealArea
    void Promise.resolve(
      router.navigate(
        {
          pathname: location.pathname,
          search: params.toString(),
          hash: location.hash,
        },
        { replace: true, state: nextState }
      )
    ).catch(reportRejection)
  }, [router, key, startCreating])
  return (
    <TokenList
      key={registry.optional(workspaceTabsService)?.activeId.value}
      token={token}
      placement={placement}
      session={registry.optional(tokenSessionService)}
      startCreating={startCreating}
      requestKey={
        startCreating || (target && state?.revealArea?.areaId === 'api.tokens')
          ? key
          : undefined
      }
    />
  )
}
export function ApiUsage() {
  return <AccountArea Content={CallHistory} intro={usageIntro} />
}

function KeyIcon() {
  return (
    <svg
      viewBox="0 0 32 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden
    >
      <path
        d="M16 7a8 8 0 1 0 0 6h4v-3h4v3h3l4-4-2-2Z"
        fill="currentColor"
        fillOpacity=".15"
      />
      <circle cx="7" cy="10" r="2" />
    </svg>
  )
}

function TokenDiagram() {
  return (
    <figure className={styles.diagram}>
      <div className={styles.connection} aria-hidden>
        <div>
          <span>
            <svg
              viewBox="0 0 32 26"
              width="30"
              height="25"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="1" y="1" width="30" height="24" rx="4" />
              <path d="M1 7h30M5 4h.3M9 4h.3M13 4h.3M11 13l-3 3 3 3M21 13l3 3-3 3M17.5 11.5l-3 9" />
            </svg>
          </span>
          Your app
        </div>
        <div>
          <span className={styles.key}>
            <KeyIcon />
          </span>
          Private key
        </div>
        <div>
          <span>
            <Logo className="w-10" />
          </span>
          Zoo account
        </div>
      </div>
      <figcaption>
        A token lets another app use your Zoo account. Keep it private.
      </figcaption>
    </figure>
  )
}

function maskToken({ id, token, label, created_at }: ApiToken) {
  return { id, label, created_at, suffix: token.slice(-4) }
}

export function TokenList({
  token,
  startCreating = false,
  placement,
  session,
  requestKey,
}: {
  token: string
  startCreating?: boolean
  placement?: TokenPlacement
  session?: TokenSession
  requestKey?: string
}) {
  useSignals()
  const [flow] = useState<TokenFlow>(
    () => (placement && session?.resume(placement)) ?? signal(undefined)
  )
  const revision = session?.revision.value
  const creation = flow.value
  const secret = creation?.status === 'ready' ? creation.secret : undefined
  const [items, setItems] = useState<ReturnType<typeof maskToken>[]>()
  const [label, setLabel] = useState('')
  const [showForm, setCreating] = useState(startCreating)
  const creating = !secret && (showForm || !!creation)
  const createButton = useRef<HTMLButtonElement>(null)
  const nameInput = useRef<HTMLInputElement>(null)
  const copyButton = useRef<HTMLButtonElement>(null)
  const returnFocus = useRef(false)
  const [copied, setCopied] = useState(false)
  const [confirm, setConfirm] = useState<string>()
  const [revoking, setRevoking] = useState(false)
  const busy = revoking || creation?.status === 'pending'
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    if (requestKey) {
      setConfirm(undefined)
      setCreating(startCreating)
    }
  }, [requestKey, startCreating])
  useEffect(() => {
    if (creating) nameInput.current?.focus()
    else if (secret) copyButton.current?.focus()
    else if (returnFocus.current) {
      createButton.current?.focus()
      returnFocus.current = false
    }
  }, [creating, secret])
  useEffect(() => {
    const controller = new AbortController()
    const client = createKCClient(token, undefined, {
      signal: controller.signal,
      cache: 'no-store',
    })
    setItems(undefined)
    setError('')
    collectApiPages(
      api_tokens.list_api_tokens_for_user_pager({ client, limit: 100 })
    )
      .then((rows) => {
        if (!controller.signal.aborted)
          setItems(rows.filter((row) => row.is_valid).map(maskToken))
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('Unable to load API tokens.')
      })
    return () => controller.abort()
  }, [token, refresh, revision])
  async function change(id?: string) {
    if (busy || !items || secret || flow.peek()?.status === 'pending') return
    setError('')
    const client = createKCClient(token)
    if (id) {
      setRevoking(true)
      try {
        await api_tokens.delete_api_token_for_user({ client, token: id })
        setItems((rows) => rows?.filter((row) => row.id !== id))
        setConfirm(undefined)
        session?.changed(id)
      } catch {
        setError('Unable to revoke the token.')
      } finally {
        setRevoking(false)
      }
      return
    }
    const request = { status: 'pending' } as const
    flow.value = request
    if (placement) session?.retain(placement, flow)
    try {
      const created = await api_tokens.create_api_token_for_user({
        client,
        label: label.trim() || undefined,
      })
      if (flow.peek() !== request) return
      setCopied(false)
      setLabel('')
      setCreating(false)
      setItems((rows) => [maskToken(created), ...(rows ?? [])])
      flow.value = { status: 'ready', id: created.id, secret: created.token }
      session?.changed()
    } catch {
      if (flow.peek() === request) flow.value = { status: 'failed' }
    }
  }
  async function copyToken() {
    if (!secret) return
    try {
      await navigator.clipboard.writeText(secret)
      if (flow.peek() !== creation) return
      setCopied(true)
      setError('')
    } catch {
      if (flow.peek() === creation)
        setError('Copy failed. Select the token and copy it manually.')
    }
  }
  function closeForm() {
    returnFocus.current = true
    flow.value = undefined
    setCreating(false)
    setLabel('')
    if (items) setError('')
  }

  return (
    <div data-reading-surface className={styles.area}>
      <div className={styles.content}>
        {secret ? (
          <section className={styles.form}>
            <strong>Save your private key</strong>
            <p>
              Copy it into your app’s private settings before you select Done.
              This is the only time you’ll see the full key. Keep it out of
              chats and code.
            </p>
            <code className={styles.secret}>{secret}</code>
            <div className={styles.actions}>
              <button onClick={closeForm}>Done</button>
              <button
                className={styles.primary}
                ref={copyButton}
                onClick={() => void copyToken()}
              >
                <CustomIcon
                  name={copied ? 'checkmark' : 'clipboard'}
                  className="w-4 h-4"
                  aria-hidden
                />
                {copied ? 'Copied' : 'Copy token'}
              </button>
            </div>
          </section>
        ) : creating ? (
          <form
            className={styles.form}
            onSubmit={(event) => {
              event.preventDefault()
              void change()
            }}
          >
            <label>
              <strong>Which app will use this key?</strong>
              <input
                ref={nameInput}
                aria-label="Token label"
                placeholder="App name (optional)"
                value={label}
                disabled={busy}
                onChange={(event) => setLabel(event.target.value)}
              />
            </label>
            <p>
              Only give this key to an app you trust. It can run paid jobs on
              your account.
            </p>
            <div className={styles.actions}>
              <button type="button" disabled={busy} onClick={closeForm}>
                Cancel
              </button>
              <button
                type="submit"
                className={styles.primary}
                disabled={busy || !items}
              >
                {busy ? 'Generating...' : 'Generate token'}
              </button>
            </div>
          </form>
        ) : null}
        {(error || creation?.status === 'failed') && (
          <div role="alert" className={styles.alert}>
            {error ||
              'Unable to create a token. Check the list before retrying.'}
            {!secret && (
              <button
                onClick={() => {
                  if (flow.peek()?.status === 'failed') {
                    flow.value = undefined
                    setCreating(true)
                  }
                  setRefresh((n) => n + 1)
                }}
              >
                Refresh
              </button>
            )}
          </div>
        )}
        <div className={styles.header}>
          <h3>Active keys{items && <span>{items.length}</span>}</h3>
          <button
            type="button"
            ref={createButton}
            className={styles.primary}
            hidden={creating || !!secret}
            disabled={busy || !items}
            onClick={() => {
              setConfirm(undefined)
              setError('')
              setCreating(true)
            }}
          >
            <CustomIcon name="plus" className="w-4 h-4" aria-hidden />
            Get API Token
          </button>
        </div>
        {!creating && !secret && items?.length === 0 && <TokenDiagram />}
        {!items && !error && <p role="status">Loading tokens...</p>}
        {items?.length === 0 && (
          <p className={styles.empty}>No apps have a key yet.</p>
        )}
        <ul className={styles.list}>
          {items?.map((row) => (
            <li key={row.id}>
              <div className={styles.row}>
                <span className={styles.badge}>
                  <KeyIcon />
                </span>
                <div className={styles.identity}>
                  <strong>{row.label || 'Untitled token'}</strong>
                  <div>
                    <code>****{row.suffix}</code>
                    <span>
                      Created {new Date(row.created_at).toLocaleDateString()}
                    </span>
                  </div>
                </div>
                {confirm !== row.id && (
                  <button
                    disabled={busy || !!secret || creating}
                    className={styles.revoke}
                    onClick={() => {
                      setError('')
                      setConfirm(row.id)
                    }}
                  >
                    Revoke
                  </button>
                )}
              </div>
              {confirm === row.id && (
                <div className={styles.confirm}>
                  <p>Apps using this key will lose access immediately.</p>
                  <div className={styles.actions}>
                    <button
                      disabled={busy}
                      onClick={() => setConfirm(undefined)}
                    >
                      Cancel
                    </button>
                    <button
                      disabled={busy}
                      className={styles.danger}
                      onClick={() => void change(row.id)}
                    >
                      Confirm revocation
                    </button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

const price = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 6,
})
const tasks: Record<string, string> = {
  '/user': 'Look up account',
  '/user/client-errors': 'Report an app error',
  '/user/api-calls': 'Read request history',
  '/user/api-tokens': 'Manage access keys',
  '/ws/ml/copilot': 'Connect to the design assistant',
  '/ws/modeling/commands': 'Connect to the modeling engine',
  '/file/conversion/step/stl': 'Convert a design for 3D printing',
  '/file/mass': 'Calculate mass',
  '/file/volume': 'Measure volume',
}

function requestName(path: string) {
  if (path.startsWith('/async/operations/')) return 'Check job progress'
  if (path.startsWith('/file/conversion/') && !tasks[path])
    return 'Convert a file'
  return tasks[path]
}

function statusText(status?: number | null) {
  if (status == null) return 'Waiting for a reply'
  switch (status) {
    case 101:
      return 'Connection opened'
    case 202:
      return 'Accepted for processing'
    case 400:
      return 'Check the inputs'
    case 401:
      return 'Sign in again'
    case 402:
      return 'Check account credit'
    case 403:
      return 'Access denied'
    case 404:
      return 'Not found'
    case 413:
      return 'File too large'
    case 429:
      return 'Too many requests. Wait and retry.'
  }
  if (status >= 500) return 'Server error. Try later.'
  if (status >= 400) return 'Request rejected'
  if (status >= 300) return 'Redirect or cached reply'
  if (status >= 200) return 'Request succeeded'
  return 'In progress'
}

export function CallHistory({ token }: { token: string }) {
  const [pages, setPages] = useState<string[]>([])
  const [result, setResult] = useState<ApiCallWithPriceResultsPage>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    setFailed(false)
    setResult(undefined)
    const client = createKCClient(token, undefined, {
      signal: controller.signal,
      cache: 'no-store',
    })
    api_calls
      .user_list_api_calls({
        client,
        limit: 25,
        page_token: pages.at(-1),
        sort_by: 'created_at_descending',
      })
      .then((page) => {
        if (!controller.signal.aborted) setResult(page)
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true)
      })
    return () => controller.abort()
  }, [token, pages])
  const next = result?.next_page
  return (
    <div data-reading-surface className={styles.history}>
      <AreaMenu>
        <button
          type="button"
          aria-label="Refresh"
          title="Refresh usage"
          className="rounded-md border-0 p-1 bg-transparent text-2 hover:bg-3/60 hover:text-default focus-visible:outline focus-visible:outline-1 focus-visible:outline-primary"
          onClick={() => setPages([])}
        >
          <CustomIcon name="refresh" className="w-4 h-4" aria-hidden />
        </button>
      </AreaMenu>
      <p className="mt-0 mb-2 text-xs text-2">{usageIntro}</p>
      {failed ? (
        <p role="alert" className={areaNotice.inlineError}>
          Unable to load API calls. Refresh to retry.
        </p>
      ) : !result ? (
        <p role="status">Loading calls...</p>
      ) : result.items.length === 0 ? (
        <p>
          No API calls yet. Requests will appear here when an app uses your
          account.
        </p>
      ) : (
        <table className="w-full text-left text-xs [overflow-wrap:anywhere]">
          <caption className="sr-only">Your recent API calls</caption>
          <thead>
            <tr>
              <th>Time</th>
              <th>Request</th>
              <th>Status</th>
              <th>Price (USD)</th>
            </tr>
          </thead>
          <tbody>
            {result.items.map((call) => {
              const path = (call.endpoint?.split('?')[0] ?? '').replace(
                /\/user\/api-tokens\/.+$/,
                '/user/api-tokens/{token}'
              )
              const name = requestName(path)
              return (
                <tr key={call.id} className="border-t b-4">
                  <td className="text-2">
                    {new Date(call.created_at).toLocaleString()}
                  </td>
                  <td>
                    {name && <div className="font-medium">{name}</div>}
                    <code className="text-2">
                      {call.method} {path}
                    </code>
                  </td>
                  <td>
                    {statusText(call.status_code)}{' '}
                    <span className="text-2">{call.status_code}</span>
                  </td>
                  <td>
                    {call.price == null
                      ? 'No price listed'
                      : price.format(call.price)}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
      <div className="mt-4 flex justify-between">
        <button
          className={styles.page}
          disabled={!pages.length}
          onClick={() => setPages((p) => p.slice(0, -1))}
        >
          Newer
        </button>
        <button
          className={styles.page}
          disabled={!next}
          onClick={() => {
            if (next) setPages([...pages, next])
          }}
        >
          Older
        </button>
      </div>
    </div>
  )
}
