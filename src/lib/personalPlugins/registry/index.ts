import type { ResourceDirectory } from '@src/lib/resources/directory'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import { personalStorage } from '@src/lib/resources/registry/personal'
import { registryReplacements } from '@src/lib/registryReplacements/registry/coordination'
import {
  createFilePluginStorage,
  type PluginStorage,
} from '@src/lib/personalPlugins/persistence'
import toast from 'react-hot-toast'
import { effect } from '@preact/signals-core'
import { settingsPagesFacet } from '@src/registry/contracts/settingsPages'
import { settingsContributionAdapter } from '@src/lib/personalPlugins/settings/adapter'
import { createPluginInstallations } from '@src/lib/personalPlugins/installations'
import { personalPluginsService } from '@src/lib/personalPlugins/registry/contract'
import type { PluginRuntime } from '@src/lib/personalPlugins/runtime'
import {
  prepareContributions,
  commandAdapter,
  type PersonalContributionOwner,
} from '@src/lib/personalPlugins/registry/contributions'
import { isErr, reportRejection } from '@src/lib/trap'
import { factory, provide, slot } from 'plankton'
import { createPluginPublication } from '@src/lib/personalPlugins/registry/publication'

// Use the same directory key for storage locks and change notifications.
export function resourcePluginStorage({ managed }: ResourceDirectory) {
  return createFilePluginStorage(
    managed,
    'personal-plugins.toml',
    (reference) => `${reference}.zds.ts`,
    managed.key
  )
}

// Create one host per account. Sessions share its registry slot and adapters,
// while each plugin runs in a separate VM.
export const createPersonalPluginsExtension = (
  storage: PluginStorage,
  account?: AbortSignal
) =>
  factory({
    dependencies: { enqueue: registryReplacements },
    create: ({ enqueue }, scope) => {
      const { content, replace } = createPluginPublication(scope)
      const settingsPages = scope.observe(settingsPagesFacet)
      const adapters = {
        'command@1': commandAdapter,
        'settings@1': settingsContributionAdapter,
      }
      const lifetime = new AbortController()
      const publish = (
        namespace: string,
        runtime: PluginRuntime | undefined,
        owner: PersonalContributionOwner
      ) => {
        return enqueue(
          async () => {
            if (!runtime) return replace(namespace, undefined)
            const items = prepareContributions(
              runtime,
              namespace,
              adapters,
              owner
            )
            if (isErr(items)) return items
            return replace(namespace, items)
          },
          {
            signal: lifetime.signal,
            cancelled: runtime ? new Error('Plugin host is closed') : undefined,
          }
        )
      }
      const installations = createPluginInstallations({
        storage,
        publish: (id, runtime) =>
          publish(`personal.installed-${id}`, runtime, {
            kind: 'personal',
            installationId: id,
          }),
        getSettingsPage: (id) =>
          settingsPages.value.find(
            (page) =>
              page.owner.kind === 'personal' && page.owner.installationId === id
          ),
        notify: (message) => {
          toast(message)
        },
      })
      let closing: Promise<void> | undefined
      function close() {
        // Reject queued publications before waiting for their sessions. Account
        // removal can itself be holding the registry queue.
        lifetime.abort()
        return (closing ??= installations.dispose())
      }
      const revoke = () => {
        void close().catch(reportRejection)
      }
      return {
        start: () => {
          if (account?.aborted) return revoke()
          account?.addEventListener('abort', revoke, { once: true })
          void installations.restore().catch(reportRejection)
        },
        exports: installations,
        items: [
          content,
          provide(personalPluginsService, installations.settings),
        ],
        dispose: () => {
          account?.removeEventListener('abort', revoke)
          return close()
        },
      }
    },
  })

// A fresh host owns each account's grants and callbacks.
// Removing its slot withdraws the entire publication before another owner starts.
export const accountPlugins = factory({
  dependencies: { collection: personalStorage, enqueue: registryReplacements },
  create({ collection, enqueue }, scope) {
    const current = collection('personal-plugins')
    const active = slot([])
    return {
      items: [active],
      start: () =>
        effect(() => {
          const owner = current.value
          const account = new AbortController()
          void enqueue(async () => {
            // A sign-out or a second account switch can overtake this request.
            if (account.signal.aborted || current.peek() !== owner) return
            await scope.replace(
              active,
              owner
                ? [
                    createPersonalPluginsExtension(
                      resourcePluginStorage(owner.directory),
                      account.signal
                    ),
                  ]
                : []
            )
          }).catch(reportRejection)
          return () => {
            // A retained command must stop working even if removal has to wait.
            account.abort()
          }
        }),
    }
  },
})

export default createZdsPlugin({
  id: 'personalPlugins',
  title: 'Personal Plugins',
  defaultSetting: 'off',
  description: 'Review and run plugins for your signed-in account.',
  items: [accountPlugins],
})
