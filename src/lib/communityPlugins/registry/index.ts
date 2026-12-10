import { createElement } from 'react'
import toast from 'react-hot-toast'
import { useSignals } from '@preact/signals-react/runtime'
import { effect, untracked } from '@preact/signals-core'
import { settingsPagesFacet } from '@src/registry/contracts/settingsPages'
import { settingsContributionAdapter } from '@src/lib/communityPlugins/settings/adapter'
import { createPluginInstallations } from '@src/lib/communityPlugins/installations'
import {
  createFilePluginStorage,
  type PluginStorage,
} from '@src/lib/communityPlugins/persistence'
import { communityPluginsService } from '@src/lib/communityPlugins/registry/contract'
import { observations as filesObservations } from '@src/registry/contracts/fileOperations'
import { readTextFile } from '@src/lib/fileSystem/readTextFile'
import { ensureDirectory } from '@src/lib/fileSystem/ensureDirectory'
import fsZds from '@src/lib/fs-zds'
import type { PluginRuntime } from '@src/lib/communityPlugins/runtime'
import type { PluginSource } from '@src/lib/communityPlugins/source'
import {
  communityContributionAdaptersFacet,
  prepareContributions,
  type CommunityContributionAdapter,
  type CommunityContributionOwner,
} from '@src/lib/communityPlugins/contributions'
import { readCommandContribution } from '@src/lib/communityPlugins/commandContribution'
import { createCommunityDocumentAdapters } from '@src/lib/communityPlugins/documentContributions'
import { observations as projectObservations } from '@src/lib/projectSession/next/contract'
import {
  pluginCompiler,
  rustPluginCompiler,
} from '@src/lib/communityPlugins/executor'
import { PluginBuilder } from '@src/lib/communityPlugins/PluginBuilder'
import {
  createPluginSession,
  type PluginSession,
} from '@src/lib/communityPlugins/session'
import {
  isRustPluginPath,
  matchesPluginSource,
} from '@src/lib/communityPlugins/source'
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
import { createSlideShortcuts } from '@src/lib/markdownSlides/shortcuts'
import { isErr, reportRejection, trap } from '@src/lib/trap'
import {
  GLOBAL_COMMAND_SCOPES,
  observations as commandObservations,
  provideCommand,
} from '@src/registry/contracts/commands'
import { factory, contribute, slot, provide, type Extension } from 'plankton'

const commandAdapter: CommunityContributionAdapter = {
  kind: 'command',
  requiredPermissions: [],
  prepare: (
    value,
    { namespace, invoke, invokeAsync, hasCallback, manifest }
  ) => {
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
        if (invokeAsync) {
          void invokeAsync(callback)
            .then((failure) => {
              if (failure) trap(failure)
            })
            .catch(reportRejection)
        } else {
          const error = invoke(callback)
          if (error) trap(error)
        }
      },
    })
  },
}

export const createCommunityPluginsExtension = (storage?: PluginStorage) =>
  factory({
    dependencies: {
      executors: executorsObservations,
      files: filesObservations,
      projects: projectObservations,
      commands: commandObservations,
    },
    create: ({ executors, files, projects, commands }, scope) => {
      const slideShortcuts = createSlideShortcuts(
        commands.commandScopeService.current,
        'communityPlugins.slides'
      )
      const content = slot([])
      const adapters = scope.observe(communityContributionAdaptersFacet)
      const settingsPages = scope.observe(settingsPagesFacet)
      const capabilities = scope.observe(executorCapabilityFacet)
      const sessions = new Map<Editor, PluginSession>()
      const retiring = new Set<Promise<void>>()
      const installed = new Map<string, readonly Extension[]>()
      let nextInstallation = 0
      let pending = Promise.resolve()
      let disposed = false
      const publish = (
        namespace: string,
        runtime: PluginRuntime | undefined,
        source?: PluginSource,
        grants?: ReadonlySet<string>,
        owner: CommunityContributionOwner = { kind: 'preview' }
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
          return createFilePluginStorage(
            {
              readFile: (path) => operations.readFile(path),
              writeFile: async (path, contents) => {
                await ensureDirectory(operations, directory)
                await operations.writeFile(path, contents)
              },
            },
            fsZds.join(directory, 'community-plugins.toml')
          )
        },
        readSource: (path) =>
          readTextFile(files.fileOperationsService.required(), path),
        publish: (id, runtime, source, grants) =>
          publish(`community.installed-${id}`, runtime, source, grants, {
            kind: 'community',
            installationId: id,
          }),
        checkContributions: (id, runtime, source, grants) => {
          const items = prepareContributions(
            runtime,
            source.manifest,
            `community.installed-${id}`,
            grants,
            adapters.value,
            { kind: 'community', installationId: id }
          )
          return isErr(items) ? items : undefined
        },
        getSettingsPage: (id) =>
          settingsPages.value.find(
            (page) =>
              page.owner.kind === 'community' &&
              page.owner.installationId === id
          ),
        notify: (message) => {
          toast(message)
        },
      })
      const capability = {
        id: 'communityPlugins.development',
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
          const namespace = `community.local-${++nextInstallation}`
          const session = createPluginSession(
            (runtime, source, grants) =>
              publish(namespace, runtime, source, grants),
            (message) => {
              toast(message)
            }
          )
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
              if (compiled?.kind === 'javascript')
                void session.update(compiled).catch(reportRejection)
              if (path && update)
                installations.updateDevelopment(path, update, editor.id)
            })
          })
          onDispose(() => {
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
        id: 'communityPlugins.builder',
        label: 'Plugin Builder',
        matches: matchesPluginSource,
        Component: ({ context }) => {
          useSignals()
          const path = context.executor.editor.src.value
          const compiler = isRustPluginPath(path)
            ? rustPluginCompiler
            : pluginCompiler
          const completion = context.executor.result(compiler).value
          return createElement(PluginBuilder, {
            source: completion.stale ? undefined : completion.data?.source,
            error: completion.stale ? undefined : completion.error,
            session: context.session,
            installations,
            path,
            editor: context.executor.editor,
            build: () => context.executor.run(rustPluginCompiler),
            building: completion.running,
          })
        },
      })
      return {
        start: () => {
          let started = false
          const stopShortcuts = slideShortcuts.start()
          const stopRestore = effect(() => {
            if (
              started ||
              (!storage && !files.fileOperationsService.current.value)
            )
              return
            started = true
            void installations.restore().catch(reportRejection)
          })
          return () => {
            stopRestore()
            stopShortcuts()
          }
        },
        items: [
          content,
          provide(communityPluginsService, {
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
          contribute(communityContributionAdaptersFacet, () => commandAdapter),
          contribute(
            communityContributionAdaptersFacet,
            () => settingsContributionAdapter
          ),
          ...createCommunityDocumentAdapters({
            capabilities: () => capabilities.peek(),
            executors: () => executors.executorsService.required(),
            projects: () => projects.projectSessionService.current.peek(),
            slideShortcuts: slideShortcuts.focus,
            markdownFiles: {
              projects: projects.projectSessionService,
              operations: files.fileOperationsService,
            },
          }).map((adapter) =>
            contribute(communityContributionAdaptersFacet, () => adapter)
          ),
          withProjectShellFeature(
            [
              contribute(executorCapabilityFacet, () => pluginCompiler),
              contribute(executorCapabilityFacet, () => rustPluginCompiler),
              contribute(editorCapabilityFacet, () => capability),
              contribute(editorViewsFacet, () => builder),
              ...slideShortcuts.items,
            ],
            'communityPlugins.builder'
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

export default createCommunityPluginsExtension()
