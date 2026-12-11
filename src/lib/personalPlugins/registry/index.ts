import toast from 'react-hot-toast'
import { effect } from '@preact/signals-core'
import { settingsPagesFacet } from '@src/registry/contracts/settingsPages'
import { settingsContributionAdapter } from '@src/lib/personalPlugins/settings/adapter'
import { createPluginInstallations } from '@src/lib/personalPlugins/installations'
import {
  createFilePluginStorage,
  type PluginStorage,
} from '@src/lib/personalPlugins/persistence'
import { personalPluginsService } from '@src/lib/personalPlugins/registry/contract'
import { observations as filesObservations } from '@src/registry/contracts/fileOperations'
import { readTextFile } from '@src/lib/fileSystem/readTextFile'
import { ensureDirectory } from '@src/lib/fileSystem/ensureDirectory'
import fsZds from '@src/lib/fs-zds'
import type { PluginRuntime } from '@src/lib/personalPlugins/runtime'
import type { PluginSource } from '@src/lib/personalPlugins/source'
import {
  personalContributionAdaptersFacet,
  prepareContributions,
  type PersonalContributionAdapter,
  type PersonalContributionOwner,
} from '@src/lib/personalPlugins/contributions'
import { isErr, reportRejection, trap } from '@src/lib/trap'
import {
  GLOBAL_COMMAND_SCOPES,
  provideCommand,
} from '@src/registry/contracts/commands'
import { factory, contribute, slot, provide, type Extension } from 'plankton'

const commandAdapter: PersonalContributionAdapter = {
  kind: 'command',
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
      onSubmit: () => {
        const error = invoke(callback)
        if (error) trap(error)
      },
    })
  },
}

export const createPersonalPluginsExtension = (storage?: PluginStorage) =>
  factory({
    dependencies: {
      files: filesObservations,
    },
    create: ({ files }, scope) => {
      const content = slot([])
      const adapters = scope.observe(personalContributionAdaptersFacet)
      const settingsPages = scope.observe(settingsPagesFacet)
      const installed = new Map<string, readonly Extension[]>()
      let pending = Promise.resolve()
      let disposed = false
      const publish = (
        namespace: string,
        runtime: PluginRuntime | undefined,
        source?: PluginSource,
        grants?: ReadonlySet<string>,
        owner: PersonalContributionOwner = { kind: 'preview' }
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
                  adapters.value,
                  owner
                )
              : []
          if (isErr(items)) return items
          const next = new Map(installed)
          if (runtime) next.set(namespace, items)
          else next.delete(namespace)
          try {
            await scope.replace(content, [...next.values()])
            installed.clear()
            for (const [id, value] of next) installed.set(id, value)
            return undefined
          } catch (cause) {
            return isErr(cause) ? cause : new Error(String(cause))
          }
        })
        pending = update.then(
          () => {},
          () => {}
        )
        return update
      }
      const installations = createPluginInstallations({
        storage: async () => {
          if (storage) return storage
          const { getAppSettingsFilePath } = await import('@src/lib/desktop')
          const directory = fsZds.dirname(await getAppSettingsFilePath())
          const operations = files.fileOperationsService.required()
          const managed = fsZds.join(directory, 'personal-plugins')
          return createFilePluginStorage(
            {
              readFile: operations.readFile,
              remove: operations.remove,
              writeFile: async (path, contents) => {
                await ensureDirectory(operations, fsZds.dirname(path))
                await operations.writeFile(path, contents)
              },
            },
            fsZds.join(directory, 'personal-plugins.toml'),
            (reference) => fsZds.join(managed, `${reference}.zds.ts`)
          )
        },
        readSource: (path) =>
          readTextFile(files.fileOperationsService.required(), path),
        publish: (id, runtime, source, grants) =>
          publish(`personal.installed-${id}`, runtime, source, grants, {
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
      return {
        start: () => {
          let started = false
          return effect(() => {
            if (
              started ||
              (!storage && !files.fileOperationsService.current.value)
            )
              return
            started = true
            void installations.restore().catch(reportRejection)
          })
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
          contribute(
            personalContributionAdaptersFacet,
            () => settingsContributionAdapter
          ),
        ],
        dispose: async () => {
          disposed = true
          await installations.dispose()
          await pending
        },
      }
    },
  })

export default createPersonalPluginsExtension()
