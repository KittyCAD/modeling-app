import { signal } from '@preact/signals-core'
import {
  parseResourceName,
  type ResourceDirectory,
  type ResourceName,
} from '@src/lib/resources/directory'

export type DismissalMarker = {
  readonly id: string
  readonly name: ResourceName
}

export function dismissalMarker(id: string): DismissalMarker | Error {
  const name = parseResourceName(id + '.dismissed')
  return name instanceof Error ? name : { id, name }
}

/** One marker per popup lets two windows dismiss different announcements independently. */
export function createDismissals({
  accountId,
  environment,
  directory,
}: {
  accountId: string
  environment: string
  directory: Pick<ResourceDirectory, 'read' | 'create'>
}) {
  const dismissed = signal<ReadonlySet<string>>(new Set())
  const key = JSON.stringify(['announcements', environment, accountId])
  let channel: BroadcastChannel | undefined
  function remember(id: string) {
    if (!dismissed.peek().has(id))
      dismissed.value = new Set([...dismissed.peek(), id])
  }
  async function save(name: ResourceName) {
    const saved = write(name)
    // Reloading can interrupt the file write after the popup disappears.
    try {
      sessionStorage.setItem(key + name, 'true')
      if (await saved) sessionStorage.removeItem(key + name)
    } catch {
      // Keep the original write running if session storage is blocked.
    }
    return saved
  }
  async function write(name: ResourceName) {
    try {
      await directory.create(name, 'true')
      return true
    } catch (error) {
      console.warn('Could not save announcement dismissal', error)
      return false
    }
  }
  return {
    key,
    accountId,
    start() {
      if (typeof BroadcastChannel === 'undefined') return
      const listener = new BroadcastChannel(key)
      channel = listener
      listener.onmessage = ({ data }) => {
        if (typeof data === 'string') remember(data)
      }
      return () => {
        listener.close()
        channel = undefined
      }
    },
    dismissed: (id: string) => dismissed.value.has(id),
    async shouldShow({ id, name }: DismissalMarker) {
      if (dismissed.peek().has(id)) return false
      try {
        if (sessionStorage.getItem(key + name) === 'true') {
          remember(id)
          await save(name)
          return false
        }
      } catch {
        // File storage can still be available.
      }
      try {
        if ((await directory.read(name)) !== undefined) return false
        // Released versions stored dismissals by account and popup ID.
        const legacy = 'zoo.popup.dismissed.' + accountId + '.' + id
        if (localStorage.getItem(legacy) === 'true') {
          remember(id)
          if (await save(name)) localStorage.removeItem(legacy)
          return false
        }
        return !dismissed.peek().has(id)
      } catch {
        // Avoid repeatedly interrupting the user when storage is inaccessible.
        return false
      }
    },
    dismiss({ id, name }: DismissalMarker) {
      remember(id)
      channel?.postMessage(id)
      return save(name)
    },
  }
}

export type Dismissals = ReturnType<typeof createDismissals>
