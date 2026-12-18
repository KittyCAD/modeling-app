import { createElement } from 'react'
import toast from 'react-hot-toast'
import { useSignals } from '@preact/signals-react/runtime'
import { effect, untracked } from '@preact/signals-core'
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
} from '@src/lib/personalPlugins/registry/contributions'
import { readCommandContribution } from '@src/lib/personalPlugins/commandContribution'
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
  editorViewsFacet,
  type Editor,
} from '@src/lib/editors/registry/contract'
import { defineEditorView } from '@src/lib/editors/views'
import { acquireAutomaticExecution } from '@src/lib/executors/automatic'
import {
  observations as executorsObservations,
  executorCapabilityFacet,
} from '@src/lib/executors/registry/contract'
import { withProjectShellFeature } from '@src/lib/projectSession/next/feature'
import { isErr, reportRejection, trap } from '@src/lib/trap'
import {
  GLOBAL_COMMAND_SCOPES,
  observations as commandObservations,
  provideCommand,
} from '@src/registry/contracts/commands'
import { factory, contribute, provide } from 'plankton'
import { createPluginPublication } from '@src/lib/personalPlugins/registry/publication'

const commandAdapter: PersonalContributionAdapter = {
  contract: 'command@1',
  requiredPermissions: [],
  prepare: (value, { namespace, invoke, hasCallback, manifest }) => {
    const command = readCommandContribution(value)
    if (isErr(command)) return command
    const { id, title, callback } = command
    if (!hasCallback(callback))
      return new Error('Expected a registered command callback')
    return provideCommand({
      id: `${namespace}.${id}`,
      name: `${namespace}.${id}`,
      displayName: `${manifest.name}: ${title}`,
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
      executors: executorsObservations,
      files: filesObservations,
      projects: projectObservations,
      commands: commandObservations,
    },
    create: ({ executors, files, projects, commands }, scope) => {
      const { content, replace } = createPluginPublication(scope)
      const adapters = scope.observe(personalContributionAdaptersFacet)
      const settingsPages = scope.observe(settingsPagesFacet)
      const capabilities = scope.observe(executorCapabilityFacet)
      const sessions = new Map<Editor, PluginSession>()
      const retiring = new Set<Promise<void>>()
      let nextInstallation = 0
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
          if (runtime && source) {
            const missing = installations.checkRequirements(source)
            if (missing) return missing
          }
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
          return replace(namespace, runtime ? items : undefined)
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
              replace: (temporary, destination) =>
                operations.rename(temporary, destination, { overwrite: true }),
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
            (runtime, source, grants) =>
              publish(namespace, runtime, source, grants),
            (message) => {
              toast(message)
            }
          )
          const stopWatching = effect(() => {
            const preview = session.published.value
            if (preview && installations.checkRequirements(preview.source))
              untracked(() => {
                void session.stop().catch(reportRejection)
              })
          })
          sessions.set(editor, session)
          let lastCompletion: symbol | undefined
          const unsubscribe = effect(() => {
            const completion = result.value
            if (completion.stale || completion.completed === lastCompletion)
              return
            lastCompletion = completion.completed
            const compiled = completion.data?.source
            const path = editor.src.value
            const update = compiled ?? completion.error
            untracked(() => {
              if (compiled) void session.update(compiled).catch(reportRejection)
              if (path && update)
                installations.updateDevelopment(path, update, editor.id)
            })
          })
          onDispose(() => {
            stopWatching()
            unsubscribe()
            releaseAutomatic()
            lease.release()
            sessions.delete(editor)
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
      const builder = defineEditorView(({ editor, onDispose }) => {
        const session = sessions.get(editor)
        if (!session)
          return new Error('Plugin development session is unavailable')
        const lease = executors.executorsService
          .required()
          .acquireExecutor(editor)
        if (isErr(lease)) return lease
        onDispose(lease.release)
        return { session, executor: lease.executor }
      })({
        id: 'personalPlugins.builder',
        label: 'Plugin Builder',
        matches: matchesPluginSource,
        Component: ({ context }) => {
          useSignals()
          const completion = context.executor.result(pluginCompiler).value
          return createElement(PluginBuilder, {
            source: completion.stale ? undefined : completion.data?.source,
            error: completion.stale ? undefined : completion.error,
            session: context.session,
            installations,
            path: context.executor.editor.src.value,
            editor: context.executor.editor,
          })
        },
      })
      return {
        start: () => {
          let started = false
          const stopRestore = effect(() => {
            if (
              started ||
              (!storage && !files.fileOperationsService.current.value)
            )
              return
            started = true
            void installations.restore().catch(reportRejection)
          })
          return stopRestore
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
                await Promise.all(
                  [...sessions.values()].map((session) => session.settled())
                )
                await Promise.all(retiring)
                await pending
              } while (previous !== pending || retiring.size > 0)
            },
          }),
          contribute(personalContributionAdaptersFacet, () => commandAdapter),
          contribute(
            personalContributionAdaptersFacet,
            () => settingsContributionAdapter
          ),
          ...createPersonalDocumentAdapters({
            capabilities: () => capabilities.peek(),
            executors: () => executors.executorsService.required(),
            projects: () => projects.projectSessionService.current.peek(),
          }).map((adapter) =>
            contribute(personalContributionAdaptersFacet, () => adapter)
          ),
          withProjectShellFeature(
            [
              contribute(executorCapabilityFacet, () => pluginCompiler),
              contribute(editorCapabilityFacet, () => capability),
              contribute(editorViewsFacet, () => builder),
            ],
            'personalPlugins.builder'
          ),
        ],
        dispose: async () => {
          disposed = true
          await installations.dispose()
          await Promise.all(
            [...sessions.values()].map((session) => session.dispose())
          )
          await Promise.all(retiring)
          await pending
        },
      }
    },
  })

export default createPersonalPluginsExtension()
