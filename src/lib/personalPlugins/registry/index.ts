import { readCommandContribution } from '@src/lib/personalPlugins/registry/contributions'
import { slot } from 'plankton'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import { personalStorage } from '@src/lib/resources/registry/personal'
import { registryReplacements } from '@src/lib/registryReplacements/registry/coordination'
import type { ResourceDirectory } from '@src/lib/resources/directory'
import { createFilePluginStorage } from '@src/lib/personalPlugins/persistence'
import { deferOperation } from '@src/lib/commands/operation'
import toast from 'react-hot-toast'
import { effect } from '@preact/signals-core'
import { settingsPagesFacet } from '@src/registry/contracts/settingsPages'
import { settingsContributionAdapter } from '@src/lib/personalPlugins/settings/adapter'
import { createPluginInstallations } from '@src/lib/personalPlugins/installations'
import { type PluginStorage } from '@src/lib/personalPlugins/persistence'
import { personalPluginsService } from '@src/lib/personalPlugins/registry/contract'
import type { PluginRuntime } from '@src/lib/personalPlugins/runtime'
import {
  prepareContributions,
  type PersonalContributionAdapter,
  type PersonalContributionOwner,
} from '@src/lib/personalPlugins/registry/contributions'
import { isErr, reportRejection } from '@src/lib/trap'
import {
  GLOBAL_COMMAND_SCOPES,
  provideCommand,
} from '@src/registry/contracts/commands'
import { factory, provide } from 'plankton'
import { createPluginPublication } from '@src/lib/personalPlugins/registry/publication'

const commandAdapter: PersonalContributionAdapter = {
  contract: 'command@1',
  requiredPermissions: [],
  prepare: (value, { namespace, manifest }) => {
    const command = readCommandContribution(value)
    if (isErr(command)) return command
    const { id, title, run } = command
    return provideCommand({
      id: `${namespace}.${id}`,
      name: `${namespace}.${id}`,
      displayName: `${manifest.name}: ${title}`,
      icon: 'function',
      groupId: namespace,
      scopes: GLOBAL_COMMAND_SCOPES,
      needsReview: false,
      operation: deferOperation(run),
    })
  },
}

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
      const adapters = [commandAdapter, settingsContributionAdapter]
      const lifetime = new AbortController()
      const publish = (
        namespace: string,
        runtime: PluginRuntime | undefined,
        owner: PersonalContributionOwner = { kind: 'preview' }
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
        dispose: async () => {
          account?.removeEventListener('abort', revoke)
          await close()
        },
      }
    },
  })

// A fresh host owns each account's grants, callbacks and development sessions.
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
