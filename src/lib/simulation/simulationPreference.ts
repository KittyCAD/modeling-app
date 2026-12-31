import { withAPIBaseURL } from '@src/lib/withBaseURL'
import { isRecord } from '@src/lib/utils'

export type Preference = 'ask' | 'always_allow' | 'never'
export type SavedPreference = { permission: Preference; version: number }
type Result = SavedPreference | Error

const conflict = () =>
  new Error(
    'Simulation permissions changed elsewhere. Review the current setting and try again.'
  )

async function requestPreference(
  token: string,
  update?: SavedPreference
): Promise<Result> {
  const failure = new Error(
    update
      ? 'Could not confirm the save. Check simulation permissions in Settings.'
      : 'Could not load simulation permissions.'
  )
  if (!token) return failure
  let stale = false
  try {
    const response = await fetch(
      withAPIBaseURL('/user/zookeeper/simulation-permission'),
      {
        method: update ? 'PUT' : 'GET',
        headers: {
          Authorization: 'Bearer ' + token,
          ...(update ? { 'Content-Type': 'application/json' } : {}),
        },
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        body: update ? JSON.stringify(update) : undefined,
      }
    )
    stale = response.status === 409
    if (response.ok) {
      const data: unknown = await response.json()
      if (isRecord(data)) {
        const { permission, version } = data
        if (
          (permission === 'ask' ||
            permission === 'always_allow' ||
            permission === 'never') &&
          typeof version === 'number' &&
          Number.isSafeInteger(version) &&
          version >= 0 &&
          (!update ||
            (permission === update.permission &&
              version === update.version + 1))
        )
          return { permission, version }
      }
    } else if (
      update &&
      !stale &&
      response.status < 500 &&
      response.status !== 408
    ) {
      return new Error('Could not save simulation permissions.')
    }
  } catch {
    // A timeout or unreadable response can follow a committed write.
  }
  if (!update) return failure
  const current = await loadSimulationPreference(token)
  if (current instanceof Error) return failure
  // A conflict never grants consent, even if the other writer chose the same value.
  if (stale || current.version > update.version + 1) return conflict()
  if (
    current.permission === update.permission &&
    current.version === update.version + 1
  )
    return current
  return new Error('Could not save simulation permissions.')
}

export function loadSimulationPreference(token: string) {
  return requestPreference(token)
}

export type SimulationPreferences = ReturnType<
  typeof createSimulationPreferences
>
/** One Simulation extension coordinates its own Settings and live requests. */
export function createSimulationPreferences() {
  // Local saves notify immediately. Other windows get only an invalidation and
  // read the authenticated account's value from the API.
  const listeners = new Set<
    (accountId: string, saved: SavedPreference) => void
  >()
  let channel: BroadcastChannel | undefined
  function openChannel() {
    if (typeof BroadcastChannel !== 'undefined')
      return new BroadcastChannel('zookeeper-simulation-permissions')
  }

  function subscribe(
    accountId: string,
    changed: (saved: SavedPreference) => void,
    refresh: () => void
  ) {
    const listener = (id: string, saved: SavedPreference) => {
      if (id === accountId) changed(saved)
    }
    function invalidate(event: MessageEvent<unknown>) {
      if (event.data === accountId) refresh()
    }
    listeners.add(listener)
    channel ??= openChannel()
    channel?.addEventListener('message', invalidate)
    window.addEventListener('focus', refresh)
    return () => {
      window.removeEventListener('focus', refresh)
      channel?.removeEventListener('message', invalidate)
      listeners.delete(listener)
      if (!listeners.size) {
        channel?.close()
        channel = undefined
      }
    }
  }

  // Only retain accounts while a write is in flight. A queued choice can advance
  // from our own preceding write, but never retry a conflict over a remote save.
  const saves = new Map<string, Promise<Result>>()

  async function save(
    accountId: string,
    token: string,
    choice: Preference,
    snapshot?: SavedPreference,
    current = () => true
  ): Promise<Result> {
    const previous = saves.get(accountId)
    async function write() {
      const base = await (previous ??
        snapshot ??
        loadSimulationPreference(token))
      if (base instanceof Error) return base
      if (!current()) return conflict()
      // A pending chat prompt can outlive a revocation on another device.
      if (!snapshot && base.permission === 'never' && choice === 'always_allow')
        return conflict()
      return requestPreference(token, {
        permission: choice,
        version: base.version,
      })
    }
    const save = write()
    saves.set(accountId, save)
    const result = await save
    const latest = saves.get(accountId) === save
    if (latest) saves.delete(accountId)
    if (!(result instanceof Error)) {
      for (const listener of listeners) listener(accountId, result)
      // Chat may already have ended, leaving no local subscribers.
      const sender = channel ?? openChannel()
      sender?.postMessage(accountId)
      if (!channel) sender?.close()
    }
    return latest
      ? result
      : new Error('A newer simulation permission was selected.')
  }

  return { subscribe, save }
}
