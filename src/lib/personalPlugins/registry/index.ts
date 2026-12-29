import type { Signal } from '@preact/signals-core'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { openAndRevealArea } from '@src/lib/workspaces/automation'
import {
  pluginWorkspaceExtension,
  authoringPreferences,
} from '@src/lib/personalPlugins/registry/workspace'
import { diagnosticSources } from '@src/lib/editorProblems/registry/contract'
import { editorsService } from '@src/lib/editors/registry/contract'
import { settingsService } from '@src/registry/contracts/settings'
import { observeService } from '@src/registry/inputs'
import { commandsFacet } from '@src/registry/contracts/commands'
import { runCommand } from '@src/lib/commands/operation'
import {
  developmentLink,
  reviewBuild,
} from '@src/lib/personalPlugins/development'
import { slot } from 'plankton'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import { personalStorage } from '@src/lib/resources/registry/personal'
import { registryReplacements } from '@src/lib/registryReplacements/registry/coordination'
import type { ResourceDirectory } from '@src/lib/resources/directory'
import { createFilePluginStorage } from '@src/lib/personalPlugins/persistence'
import { deferOperation } from '@src/lib/commands/operation'
import { createElement } from 'react'
import toast from 'react-hot-toast'
import { useSignals } from '@preact/signals-react/runtime'
import { effect, signal, untracked } from '@preact/signals-core'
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
import { readCommandContribution } from '@src/lib/personalPlugins/registry/contributions'
import { createPersonalDocumentAdapters } from '@src/lib/personalPlugins/documentContributions'
import { observations as projectObservations } from '@src/lib/projectSession/next/contract'
import { pluginCompiler } from '@src/lib/personalPlugins/executor'
import { PluginBuilder } from '@src/lib/personalPlugins/PluginBuilder'
import {
  createPluginSession,
  type PluginSession,
} from '@src/lib/personalPlugins/session'
import { matchesPluginSource } from '@src/lib/personalPlugins/source'
import {
  editorCapabilityFacet,
  workspaceAreasFacet,
  type Editor,
} from '@src/lib/editors/registry/contract'
import { defineEditorArea } from '@src/lib/editors/areas'
import { acquireAutomaticExecution } from '@src/lib/executors/automatic'
import {
  observations as executorsObservations,
  type Executor,
  executorCapabilityFacet,
} from '@src/lib/executors/registry/contract'
import {
  GLOBAL_COMMAND_SCOPES,
  provideCommand,
} from '@src/registry/contracts/commands'
import { factory, contribute, provide } from 'plankton'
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
    dependencies: {
      enqueue: registryReplacements,
      preferences: observeService(settingsService),
      editors: observeService(editorsService),
      executors: executorsObservations,
      projects: projectObservations,
      tabs: observeService(workspaceTabsService),
    },
    create: (
      { enqueue, preferences, editors, executors, projects, tabs },
      scope
    ) => {
      const { content, replace } = createPluginPublication(scope)
      const areas = scope.observe(workspaceAreasFacet)
      const palette = scope.observe(commandsFacet)
      const linkFor = (editor: Editor) =>
        developmentLink(
          editor.src.value,
          editors.current.value?.openingFor(editor)
        )
      const settingsPages = scope.observe(settingsPagesFacet)
      // Saving an unnamed buffer can bind the Area before the editor capability
      // starts. The capability owns the executor lease for the whole session.
      const sessions = signal(
        new Map<
          Editor,
          {
            session: PluginSession
            executor: Executor
            namespace: string
            approval: Signal<string | undefined>
          }
        >()
      )
      const capabilities = scope.observe(executorCapabilityFacet)
      const retiring = new Set<Promise<void>>()
      let nextInstallation = 0
      const adapters = [
        commandAdapter,
        settingsContributionAdapter,
        ...createPersonalDocumentAdapters({
          capabilities: () => capabilities.peek(),
          executors: () => executors.executorsService.required(),
          projects: () => projects.projectSessionService.current.peek(),
        }),
      ]
      const lifetime = new AbortController()
      let publicationRevision = 0
      const publish = (
        namespace: string,
        runtime: PluginRuntime | undefined,
        owner: PersonalContributionOwner = { kind: 'preview' }
      ) => {
        publicationRevision++
        return enqueue(
          async () => {
            if (runtime) {
              const missing = installations.checkRequirements(runtime.source)
              if (missing) return missing
            }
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
      const capability = {
        id: 'personalPlugins.development',
        matches: matchesPluginSource,
        setup: ({
          editor,
          onDispose,
        }: {
          editor: Editor
          onDispose: (fn: () => void) => void
        }) => {
          const lease = executors.executorsService
            .required()
            .acquireExecutor(editor)
          if (isErr(lease)) return lease
          const releaseAutomatic = acquireAutomaticExecution(
            lease.executor,
            pluginCompiler
          )
          const result = lease.executor.result(pluginCompiler)
          const namespace = `personal.local-${++nextInstallation}`
          const session = createPluginSession(
            (runtime) => publish(namespace, runtime),
            (message) => {
              toast(message)
            }
          )
          sessions.value = new Map(sessions.peek()).set(editor, {
            session,
            approval: signal<string>(),
            executor: lease.executor,
            namespace,
          })
          const stopWatching = effect(() => {
            const preview = session.published.value
            if (preview && installations.checkRequirements(preview.source))
              untracked(() => {
                void session.stop().catch(reportRejection)
              })
          })
          let lastCompletion: symbol | undefined
          let previousLink: string | undefined
          const unsubscribe = effect(() => {
            const completion = result.value
            const path = linkFor(editor)
            if (path !== previousLink) {
              if (previousLink) installations.releaseDevelopment(editor.id)
              previousLink = path
              lastCompletion = undefined
            }
            if (completion.stale || completion.completed === lastCompletion)
              return
            lastCompletion = completion.completed
            const compiled = completion.data?.source
            const update = compiled ?? completion.error
            untracked(() => {
              const policy = preferences.current
                .peek()
                ?.current.peek().pluginAuthoring
              if (
                compiled &&
                policy?.reloadPluginPreview?.currentSignal.peek() !== false
              )
                void session.update(compiled).catch(reportRejection)
              if (
                completion.error &&
                policy?.keepPluginPreview?.currentSignal.peek() === false
              )
                void session.stop().catch(reportRejection)
              if (path && update)
                installations.updateDevelopment(path, update, editor.id)
            })
          })
          onDispose(() => {
            stopWatching()
            unsubscribe()
            releaseAutomatic()
            lease.release()
            const remaining = new Map(sessions.peek())
            remaining.delete(editor)
            sessions.value = remaining
            installations.releaseDevelopment(editor.id)
            const closing = session.dispose().catch(reportRejection)
            retiring.add(closing)
            void closing
              .then(() => retiring.delete(closing))
              .catch(reportRejection)
          })
          return undefined
        },
      }
      const builder = defineEditorArea({
        id: 'personalPlugins.builder',
        label: 'Plugin Builder',
        Unbound: () =>
          createElement(
            'p',
            { className: 'm-auto p-4 text-center text-sm text-2' },
            'Open a .zds.ts or .zds.js file, or choose New personal plugin from the command palette.'
          ),
        icon: 'function',
        matches: matchesPluginSource,
        Component: ({ editor }) => {
          useSignals()
          const development = sessions.value.get(editor)
          if (!development) return null
          const completion = development.executor.result(pluginCompiler).value
          const selected = tabs.current.value?.selection.value
          const views = areas.value
            .filter((area) =>
              area.id.startsWith(development.namespace + '.view.')
            )
            .map((area) => ({
              id: area.id,
              label: area.label,
              open: selected?.fileAreas?.some((item) => item.id === area.id)
                ? () => {
                    if (
                      tabs.current.peek()?.selection.peek() !== selected ||
                      !areas.peek().includes(area)
                    )
                      return
                    const result = openAndRevealArea(selected.arrangement, area)
                    if (result instanceof Error) toast(result.message)
                  }
                : undefined,
            }))
          return createElement(PluginBuilder, {
            views,
            source: completion.stale ? undefined : completion.data?.source,
            error: completion.stale ? undefined : completion.error,
            session: development.session,
            approval: development.approval,
            review: reviewBuild(
              installations,
              development.session,
              completion.stale ? undefined : completion.data?.source,
              () =>
                !editor.signal.aborted &&
                sessions.peek().get(editor) === development &&
                !development.executor.result(pluginCompiler).peek().stale &&
                development.executor.result(pluginCompiler).peek().completed ===
                  completion.completed
            ),
            run: async (id: string) => {
              const command = palette
                .peek()
                .find(
                  (command) => command.id === development.namespace + '.' + id
                )
              if (command) await runCommand(command)
            },
            path: linkFor(editor),
            editor,
          })
        },
      })
      let closing: Promise<void> | undefined
      function close() {
        // Reject queued publications before waiting for their sessions. Account
        // removal can itself be holding the registry queue.
        lifetime.abort()
        return (closing ??= Promise.all([
          installations.dispose(),
          ...[...sessions.peek().values()].map(({ session }) =>
            session.dispose()
          ),
          ...retiring,
        ]).then(() => undefined))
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
          provide(personalPluginsService, {
            ...installations.settings,
            settled: async () => {
              let previous: number
              do {
                previous = publicationRevision
                await installations.settled()
                await Promise.all(
                  [...sessions.peek().values()].map(({ session }) =>
                    session.settled()
                  )
                )
                await Promise.all(retiring)
              } while (previous !== publicationRevision || retiring.size > 0)
            },
          }),
          contribute(executorCapabilityFacet, () => pluginCompiler),
          contribute(editorCapabilityFacet, () => capability),
          contribute(workspaceAreasFacet, () => builder),
          contribute(diagnosticSources, () => ({
            kind: 'execution' as const,
            read: ({ editor }) => {
              const result = sessions.value
                .get(editor)
                ?.executor.result(pluginCompiler).value
              if (
                !result ||
                result.stale ||
                !result.error ||
                !editor.contents.value.trim()
              )
                return []
              return [
                {
                  from: 0,
                  to: 0,
                  severity: 'error' as const,
                  message: result.error.message,
                  source: 'Plugin Builder',
                },
              ]
            },
          })),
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
                    pluginWorkspaceExtension,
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

export default [
  authoringPreferences,
  createZdsPlugin({
    id: 'personalPlugins',
    title: 'Personal Plugins',
    defaultSetting: 'off',
    description: 'Review and run plugins for your signed-in account.',
    items: [accountPlugins],
  }),
]
