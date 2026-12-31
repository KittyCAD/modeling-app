import { effect, signal, type ReadonlySignal } from '@preact/signals-core'
import { factory } from 'plankton'
import {
  applyAppearancePatch,
  type KeeperAppearance,
  type KeeperAppearancePatch,
  type KeeperProfile,
  parseAppearance,
  parseAppearancePatch,
} from '@src/lib/playground/keeperAppearance'
import { parseResourceName } from '@src/lib/resources/directory'
import { personalStorage } from '@src/lib/resources/registry/personal'
import { isErr } from '@src/lib/trap'

function readAppearance(text: string | undefined): KeeperAppearance | Error {
  if (text === undefined) return {}
  try {
    const saved = parseAppearance(JSON.parse(text))
    if (saved) return saved
  } catch {
    // Preserve unreadable data for recovery.
  }
  return new Error('Could not read the saved Zookeeper appearance.')
}

function openChannel(key: string) {
  try {
    if (typeof BroadcastChannel !== 'undefined')
      return new BroadcastChannel(key)
  } catch {
    // The open hubs still share this Registry when cross-window messaging is blocked.
  }
}

export const keeperProfile = factory({
  dependencies: { collection: personalStorage },
  create({ collection }) {
    const resources = collection('playground')
    const current = signal<KeeperProfile | undefined>()
    function connect() {
      const scope = resources.value
      const file = parseResourceName('keeper.json')
      if (!scope || isErr(file)) return
      const { accountId, environment, directory } = scope
      const key = JSON.stringify(['playground.keeper', environment, accountId])
      const channel = openChannel(key)
      const appearance = signal<KeeperAppearance>({})
      let pending = Promise.resolve()
      const active = () =>
        current.peek() === profile && resources.peek() === scope

      const stale = new Error('The active Zookeeper profile has changed.')
      const sync = async (patch?: KeeperAppearancePatch) => {
        if (!active()) return Promise.reject(stale)
        const saved = readAppearance(await directory.read(file))
        if (!active()) return Promise.reject(stale)
        if (isErr(saved)) return Promise.reject(saved)
        if (!patch) {
          appearance.value = saved
          return
        }
        const next = applyAppearancePatch(saved, patch)
        await directory.write(file, JSON.stringify(next))
        if (!active()) return Promise.reject(stale)
        appearance.value = next
        channel?.postMessage('changed')
      }

      // Keep rapid edits in order. When two ZDS windows are open, lock
      // the full read/modify/write operation and send only an invalidation.
      function enqueue(patch?: KeeperAppearancePatch) {
        const run = () => sync(patch)
        const result = pending.then(
          () => globalThis.navigator?.locks?.request(key, run) ?? run()
        )
        pending = result.catch(() => {})
        return result
      }
      const profile: KeeperProfile = {
        appearance,
        update(input) {
          if (!active()) return Promise.reject(stale)
          const patch = parseAppearancePatch({ ...input })
          if (!patch)
            return Promise.reject(
              new Error('Invalid Zookeeper appearance change.')
            )
          return enqueue(patch)
        },
      }
      function refresh() {
        void enqueue().catch((error) => {
          if (active())
            console.warn('Could not load Zookeeper appearance', error)
        })
      }

      current.value = profile
      if (channel) channel.onmessage = refresh
      refresh()
      return () => {
        current.value = undefined
        channel?.close()
      }
    }
    const profiles: ReadonlySignal<KeeperProfile | undefined> = current
    return {
      exports: profiles,
      start: () => effect(connect),
    }
  },
})
