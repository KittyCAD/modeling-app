import { signal } from '@preact/signals-core'
import {
  parseResourceName,
  type ResourceDirectory,
  type ResourceName,
} from '@src/lib/resources/directory'
import * as Either from 'effect/Either'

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
    try {
      await directory.create(name, 'true')
      Either.try(() => sessionStorage.removeItem(key + name))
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
      const pending = Either.try(() => sessionStorage.getItem(key + name))
      if (Either.getOrUndefined(pending) === 'true') {
        remember(id)
        await save(name)
        return false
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
      Either.try(() => sessionStorage.setItem(key + name, 'true'))
      remember(id)
      channel?.postMessage(id)
      return save(name)
    },
  }
}

export type Dismissals = ReturnType<typeof createDismissals>
