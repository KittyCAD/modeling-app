import {
  api_calls,
  api_tokens,
  type ApiCallWithPriceResultsPage,
  type ApiToken,
} from '@kittycad/lib'
import { useSignals } from '@preact/signals-react/runtime'
import { useEffect, useState, type ComponentType } from 'react'
import { collectApiPages } from '@src/lib/apiPagination'
import { authService } from '@src/lib/auth/registry/contract'
import { useApp } from '@src/lib/boot'
import { createKCClient } from '@src/lib/kcClient'

const button =
  'rounded border b-4 bg-2 px-3 py-1.5 hover:bg-3 disabled:opacity-50'
const panel = 'h-full overflow-auto p-5 text-sm'
const title = 'mb-4 text-lg font-semibold'

function AccountArea({
  Content,
}: {
  Content: ComponentType<{ token: string }>
}) {
  useSignals()
  const auth = useApp().registry.required(authService)
  const user = auth.user.value
  return user ? (
    <Content key={user.id} token={auth.token.value} />
  ) : (
    <p className="p-5">Sign in to manage your Zoo API account.</p>
  )
}

export function ApiTokens() {
  return <AccountArea Content={TokenList} />
}
export function ApiUsage() {
  return <AccountArea Content={CallHistory} />
}

export function TokenList({ token }: { token: string }) {
  const [items, setItems] = useState<ApiToken[]>()
  const [label, setLabel] = useState('')
  const [secret, setSecret] = useState<string>()
  const [copied, setCopied] = useState(false)
  const [confirm, setConfirm] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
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
          setItems(rows.filter((row) => row.is_valid))
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('Unable to load API tokens.')
      })
    return () => controller.abort()
  }, [token, refresh])
  async function change(id?: string) {
    if (busy || !items) return
    setBusy(true)
    setError('')
    const client = createKCClient(token)
    try {
      if (id) {
        await api_tokens.delete_api_token_for_user({ client, token: id })
        setItems((rows) => rows?.filter((row) => row.id !== id))
        setConfirm(undefined)
      } else {
        const created = await api_tokens.create_api_token_for_user({
          client,
          label: label.trim() || undefined,
        })
        setSecret(created.token)
        setCopied(false)
        setLabel('')
        setItems((rows) => [
          { ...created, token: created.token.slice(-4) },
          ...(rows ?? []),
        ])
      }
    } catch {
      setError(
        id
          ? 'Unable to revoke the token.'
          : 'Unable to create a token. Check the list before retrying.'
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className={panel} aria-label="API tokens">
      <h1 className={title}>API tokens</h1>
      {secret ? (
        <div className="rounded bg-2 p-3">
          <p>
            Copy this token now. It will be hidden when you leave this
            workspace.
          </p>
          <code className="my-3 block select-all break-all">{secret}</code>
          <button
            className={button}
            onClick={() =>
              void navigator.clipboard
                .writeText(secret)
                .then(() => setCopied(true))
                .catch(() =>
                  setError(
                    'Copy failed. Select the token and copy it manually.'
                  )
                )
            }
          >
            {copied ? 'Copied' : 'Copy token'}
          </button>
          <button
            className={button}
            onClick={() => {
              setSecret(undefined)
              setError('')
            }}
          >
            Done
          </button>
        </div>
      ) : (
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            void change()
          }}
        >
          <input
            className="min-w-0 flex-1 rounded border b-4 bg-default px-2"
            aria-label="Token label"
            placeholder="Label (optional)"
            value={label}
            disabled={busy}
            onChange={(event) => setLabel(event.target.value)}
          />
          <button type="submit" className={button} disabled={busy || !items}>
            Generate token
          </button>
        </form>
      )}
      {error && (
        <p role="alert" className="my-3">
          {error}{' '}
          <button className={button} onClick={() => setRefresh((n) => n + 1)}>
            Refresh
          </button>
        </p>
      )}
      {!items && !error && <p role="status">Loading tokens...</p>}
      {items?.length === 0 && <p className="mt-4">No active tokens.</p>}
      <ul className="mt-4 divide-y">
        {items?.map((row) => (
          <li
            key={row.id}
            className="flex flex-wrap items-center justify-between gap-2 py-3"
          >
            <div className="min-w-0">
              <p className="break-all font-medium">
                {row.label || 'Untitled token'}
              </p>
              <code>****{row.token.slice(-4)}</code>{' '}
              <span className="text-2">
                Created {new Date(row.created_at).toLocaleDateString()}
              </span>
            </div>
            {confirm === row.id ? (
              <div>
                <p>Apps using this token will lose access.</p>
                <button
                  disabled={busy}
                  className={button}
                  onClick={() => void change(row.id)}
                >
                  Confirm revocation
                </button>{' '}
                <button
                  disabled={busy}
                  className={button}
                  onClick={() => setConfirm(undefined)}
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                disabled={busy || !!secret}
                className={button}
                onClick={() => setConfirm(row.id)}
              >
                Revoke
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

const price = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 6,
})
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
    <section className={panel} aria-label="API usage">
      <div className="flex items-baseline justify-between">
        <h1 className={title}>API usage</h1>
        <button className={button} onClick={() => setPages([])}>
          Refresh
        </button>
      </div>
      {failed ? (
        <p role="alert">Unable to load API calls. Refresh to retry.</p>
      ) : !result ? (
        <p role="status">Loading calls...</p>
      ) : result.items.length === 0 ? (
        <p>No API calls yet.</p>
      ) : (
        <table className="w-full text-left">
          <caption className="sr-only">Your recent API calls</caption>
          <thead>
            <tr>
              <th>Time</th>
              <th>Request</th>
              <th>Status</th>
              <th>Price</th>
            </tr>
          </thead>
          <tbody>
            {result.items.map((call) => (
              <tr key={call.id} className="border-t b-4">
                <td className="py-3 pr-2">
                  {new Date(call.created_at).toLocaleString()}
                </td>
                <td className="break-all pr-2 font-mono">
                  {call.method} {call.endpoint?.split('?')[0]}
                </td>
                <td className="pr-2">{call.status_code ?? 'Pending'}</td>
                <td>{call.price == null ? '-' : price.format(call.price)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="mt-4 flex justify-between">
        <button
          className={button}
          disabled={!pages.length}
          onClick={() => setPages((p) => p.slice(0, -1))}
        >
          Newer
        </button>
        <button
          className={button}
          disabled={!next}
          onClick={() => {
            if (next) setPages([...pages, next])
          }}
        >
          Older
        </button>
      </div>
    </section>
  )
}
