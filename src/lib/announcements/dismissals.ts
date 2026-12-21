import { signal } from '@preact/signals-core'
import type { ResourceDirectory } from '@src/lib/resources/directory'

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
  async function save(id: string) {
    try {
      await directory.create(id + '.dismissed', 'true')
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
    async shouldShow(id: string) {
      if (dismissed.peek().has(id)) return false
      try {
        if ((await directory.read(id + '.dismissed')) !== undefined)
          return false
        // Released versions stored dismissals by account and popup ID.
        const legacy = 'zoo.popup.dismissed.' + accountId + '.' + id
        if (localStorage.getItem(legacy) === 'true') {
          remember(id)
          if (await save(id)) localStorage.removeItem(legacy)
          return false
        }
        return !dismissed.peek().has(id)
      } catch {
        // Avoid repeatedly interrupting the user when storage is inaccessible.
        return false
      }
    },
    dismiss(id: string) {
      remember(id)
      channel?.postMessage(id)
      return save(id)
    },
  }
}

export type Dismissals = ReturnType<typeof createDismissals>
