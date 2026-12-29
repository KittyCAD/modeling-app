import { slot } from 'plankton'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import { personalStorage } from '@src/lib/resources/registry/personal'
import { replacements } from '@src/lib/projectSession/next/feature'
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

const commandAdapter: PersonalContributionAdapter = {
  contract: 'command@1',
  requiredPermissions: [],
  prepare: (value, { namespace, invoke, hasCallback, manifest }) => {
    if (
      !value ||
      typeof value !== 'object' ||
      !('id' in value) ||
      typeof value.id !== 'string' ||
      !/^[a-z][a-z0-9-]{0,63}$/.test(value.id) ||
      !('title' in value) ||
      typeof value.title !== 'string' ||
      !value.title.trim() ||
      value.title.length > 120
    ) {
      return new Error('Commands require a short id and title.')
    }
    if (
      !('run' in value) ||
      !value.run ||
      typeof value.run !== 'object' ||
      !('callback' in value.run) ||
      typeof value.run.callback !== 'number' ||
      !hasCallback(value.run.callback)
    )
      return new Error('Expected a registered command callback')
    const callback = value.run.callback
    return provideCommand({
      id: `${namespace}.${value.id}`,
      name: `${namespace}.${value.id}`,
      displayName: `${manifest.name}: ${value.title}`,
      icon: 'function',
      groupId: namespace,
      scopes: GLOBAL_COMMAND_SCOPES,
      needsReview: false,
      operation: deferOperation(() => invoke(callback)),
    })
  },
}

export const createPersonalPluginsExtension = (storage: PluginStorage) =>
  factory({
    dependencies: {},
    create: (_, scope) => {
      const { content, replace } = createPluginPublication(scope)
      const adapters = scope.observe(personalContributionAdaptersFacet)
      let pending = Promise.resolve()
      let disposed = false
      const publish = (
        namespace: string,
        runtime: PluginRuntime | undefined,
        source?: PluginSource,
        grants?: ReadonlySet<string>
      ) => {
        const update = pending.then(async () => {
          if (disposed)
            return runtime ? new Error('Plugin host is closed') : undefined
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
        })
        pending = update.then(
          () => {},
          () => {}
        )
        return update
      }
      const installations = createPluginInstallations({
        storage: async () => storage,
        // Only a bound Editor can supply development code. Never follow a stored path at startup.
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
          provide(personalPluginsService, {
            ...installations,
            settled: async () => {
              let previous: Promise<void>
              do {
                previous = pending
                await installations.settled()
                await pending
              } while (previous !== pending)
            },
          }),
          contribute(personalContributionAdaptersFacet, () => commandAdapter),
        ],
        dispose: async () => {
          disposed = true
          await installations.dispose()
          await pending
        },
      }
    },
  })

// A fresh host owns each account's grants, callbacks and development sessions.
// Removing its slot withdraws the entire publication before another owner starts.
export const accountPlugins = factory({
  dependencies: { collection: personalStorage, enqueue: replacements },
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
