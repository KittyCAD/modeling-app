import { readCommandContribution } from '@src/lib/personalPlugins/commandContribution'
import { slot } from 'plankton'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import { personalStorage } from '@src/lib/resources/registry/personal'
import { registryReplacements } from '@src/lib/registryReplacements/registry/coordination'
import { resourcePluginStorage } from '@src/lib/personalPlugins/registry/storage'
import { deferOperation } from '@src/lib/commands/operation'
import toast from 'react-hot-toast'
import { effect } from '@preact/signals-core'
import { createPluginInstallations } from '@src/lib/personalPlugins/installations'
import { type PluginStorage } from '@src/lib/personalPlugins/persistence'
import { personalPluginsService } from '@src/lib/personalPlugins/registry/contract'
import type { PluginRuntime } from '@src/lib/personalPlugins/runtime'
import type { PluginSource } from '@src/lib/personalPlugins/source'
import {
  personalContributionAdaptersFacet,
  prepareContributions,
  type PersonalContributionAdapter,
} from '@src/lib/personalPlugins/registry/contributions'
import { isErr, reportRejection } from '@src/lib/trap'
import {
  GLOBAL_COMMAND_SCOPES,
  provideCommand,
} from '@src/registry/contracts/commands'
import { factory, contribute, provide } from 'plankton'
import { createPluginPublication } from '@src/lib/personalPlugins/registry/publication'

// Registering a command adds a palette entry. It grants no access to ZDS.
// Use the installation namespace for lookup because titles and local IDs
// come from plugin authors. QuickJS checks each privileged call separately.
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

// Create one host per account. Sessions share its registry slot and adapters,
// while each plugin runs in a separate VM.
export const createPersonalPluginsExtension = (storage: PluginStorage) =>
  factory({
    dependencies: { enqueue: registryReplacements },
    create: ({ enqueue }, scope) => {
      const { content, replace } = createPluginPublication(scope)
      const adapters = scope.observe(personalContributionAdaptersFacet)
      const lifetime = new AbortController()
      const publish = (
        namespace: string,
        runtime: PluginRuntime | undefined,
        source?: PluginSource,
        grants?: ReadonlySet<string>
      ) => {
        // Resolve adapters inside the same queue as account and feature changes.
        // A feature that provided an adapter may have disappeared while we waited.
        return enqueue(
          async () => {
            const items =
              runtime && source && grants
                ? prepareContributions(
                    runtime,
                    source.manifest,
                    namespace,
                    grants,
                    adapters.value
                  )
                : []
            if (isErr(items)) return items
            return replace(namespace, runtime ? items : undefined)
          },
          {
            signal: lifetime.signal,
            cancelled: runtime ? new Error('Plugin host is closed') : undefined,
          }
        )
      }
      const installations = createPluginInstallations({
        storage: async () => storage,
        // A stored path could point at an unrelated file. Wait for an open
        // editor to supply a build instead of reading that path at startup.
        readSource: async () =>
          Promise.reject(
            new Error('Open the linked plugin file to resume development.')
          ),
        publish: (id, runtime, source, grants) =>
          publish(`personal.installed-${id}`, runtime, source, grants),
        notify: (message) => {
          toast(message)
        },
      })
      return {
        start: () => {
          void installations.restore().catch(reportRejection)
        },
        items: [
          content,
          provide(personalPluginsService, installations),
          contribute(personalContributionAdaptersFacet, () => commandAdapter),
        ],
        dispose: async () => {
          // Account removal is itself a replacement. Release queued publications
          // before waiting for the sessions that submitted them.
          lifetime.abort()
          await installations.dispose()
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
          let stale = false
          void enqueue(async () => {
            // A sign-out or a second account switch can overtake this request.
            if (stale || current.peek() !== owner) return
            await scope.replace(
              active,
              owner
                ? [
                    createPersonalPluginsExtension(
                      resourcePluginStorage(owner.directory)
                    ),
                  ]
                : []
            )
          }).catch(reportRejection)
          return () => {
            stale = true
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
