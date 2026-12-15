import { computed, effect, signal } from '@preact/signals-core'
import type * as Publication from '@src/lib/publishing/publication'
import type { PublishCurrentProjectArgs } from '@src/lib/publishing/publication'
import type {
  CloudApiConfig,
  RemoteProjectSummary,
} from '@src/lib/cloudProjects/runtime/types'
import { createCloudProjectRuntime } from '@src/lib/cloudProjects/runtime'
import { CloudApiError } from '@src/lib/cloudProjects/runtime/api'
import { listenForProjectEvents } from '@src/lib/cloudProjects/runtime/projectEvents'
import { createFileOperationsScheduler } from '@src/lib/fileSystem/scheduler'
import type { FileOperationsMount } from '@src/lib/fileSystem/mounts'
import type { IZooDesignStudioFS } from '@src/lib/fs-zds/interface'
import { isOffline } from '@src/lib/networkStatus'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import { reportRejection } from '@src/lib/trap'

import { collectProjectFilesForUpload } from '@src/lib/projectSession/projectFiles'
import type { ProjectArchiveFile } from '@src/lib/cloudProjects/runtime/types'
import type { ProjectPublishSubmission } from '@src/lib/publishing/publication'
import { getProjectTitleFromProjectTomlContents } from '@src/lib/projectTomlMetadata'
import { PROJECT_SETTINGS_FILE_NAME } from '@src/lib/constants'

const loadPublication = () => import('@src/lib/publishing/publication')

type PreviewCheck = {
  signal?: AbortSignal
  repeat: boolean
  result: Promise<boolean>
}

/** Owns cloud persistence, revision acknowledgments, and the mounted file adapter. */
export function createCloudProjectsServices(
  paths: IZooDesignStudioFS,
  config: () => CloudApiConfig
) {
  const fileSystem = createCloudProjectRuntime(paths, config)
  const { projects } = fileSystem
  const scheduler = createFileOperationsScheduler(fileSystem, {
    // Cloud paths remain case-sensitive on every desktop platform.
    pathLockKey: (path) => path,
    atomicFileReads: true,
    captureMutationGuard: fileSystem.captureMutationGuard,
  })
  const thumbnails = signal<ReadonlyMap<string, string>>(new Map())
  const thumbnailWatches = signal<ReadonlyMap<string, number>>(new Map())
  const hasThumbnailWatches = computed(() => thumbnailWatches.value.size > 0)
  const offline = signal(isOffline())
  const updateNetwork = () => {
    offline.value = isOffline()
  }
  globalThis.window?.addEventListener('online', updateNetwork)
  globalThis.window?.addEventListener('offline', updateNetwork)
  let previewEventScope: AbortController | undefined
  let previewEventsReady = false
  const observedPreviews = new Set<string>()
  const previewChecks = new Map<string, PreviewCheck>()
  const thumbnailVersions = new Map<
    string,
    { version: string; owner?: string }
  >()
  const thumbnailRequests = new Map<string, string>()
  let disposed = false
  const pendingPreviews = new Map<
    string,
    {
      version: string
      timer?: ReturnType<typeof setTimeout>
    }
  >()
  const thumbnailVersion = (project: RemoteProjectSummary) =>
    JSON.stringify([
      config().accountId,
      project.revision,
      project.updated_at,
      project.preview_status,
    ])
  const loadThumbnail = (project: RemoteProjectSummary) => {
    const version = thumbnailVersion(project)
    if (
      thumbnailVersions.get(project.id)?.version === version ||
      thumbnailRequests.get(project.id) === version
    )
      return
    thumbnailRequests.set(project.id, version)
    void fileSystem
      .thumbnail(project)
      .then((url) => {
        const current = projects.peek().find((item) => item.id === project.id)
        if (
          disposed ||
          !current ||
          thumbnailVersion(current) !== version ||
          thumbnailRequests.get(project.id) !== version
        )
          return
        if (url && !thumbnailWatches.peek().has(project.id)) return
        // Remember missing thumbnails too, even if the card scrolled away.
        // Project metadata or account changes produce a new cache version.
        thumbnailVersions.set(project.id, {
          version,
          owner: config().accountId,
        })
        const next = new Map(thumbnails.peek())
        if (url) next.set(project.id, url)
        else next.delete(project.id)
        thumbnails.value = next
      })
      .catch(reportRejection)
      .finally(() => {
        if (thumbnailRequests.get(project.id) === version)
          thumbnailRequests.delete(project.id)
      })
  }
  const clearPendingPreview = (id: string) => {
    clearTimeout(pendingPreviews.get(id)?.timer)
    pendingPreviews.delete(id)
  }
  const checkPreview = (id: string, invalidated = false): Promise<boolean> => {
    const signal = previewEventScope?.signal
    const running = previewChecks.get(id)
    if (running && running.signal === signal) {
      if (invalidated) running.repeat = true
      return running.result
    }
    const check: PreviewCheck = {
      signal,
      repeat: false,
      result: Promise.resolve().then(async () => {
        try {
          for (;;) {
            if (
              disposed ||
              signal?.aborted ||
              offline.peek() ||
              !thumbnailWatches.peek().has(id)
            )
              return false
            check.repeat = false
            try {
              const pending = await fileSystem.checkThumbnailPreview(id, signal)
              if (!check.repeat) return pending
            } catch (error) {
              // An event received during a failed read still needs a fresh read.
              if (!check.repeat) return Promise.reject(error)
            }
          }
        } finally {
          if (previewChecks.get(id) === check) previewChecks.delete(id)
        }
      }),
    }
    previewChecks.set(id, check)
    return check.result
  }
  const refreshWatchedPreview = (id: string) => {
    if (!thumbnailWatches.peek().has(id)) {
      observedPreviews.delete(id)
      return
    }
    observedPreviews.add(id)
    const scope = previewEventScope
    void checkPreview(id, true).catch((error: unknown) => {
      if (previewEventScope !== scope) return
      observedPreviews.delete(id)
      reportRejection(error)
    })
  }
  const stopPreviewEvents = effect(() => {
    if (!hasThumbnailWatches.value || offline.value) return
    const requestConfig = config()
    if (
      !requestConfig.enabled ||
      !(requestConfig.accountId || requestConfig.token)
    )
      return

    const scope = new AbortController()
    previewEventScope = scope
    const { signal } = scope
    let reconnect: ReturnType<typeof setTimeout> | undefined
    let retryDelay = 1_000
    const connect = async () => {
      try {
        await listenForProjectEvents(requestConfig, signal, (event) => {
          if (signal.aborted) return
          if (event.type === 'ready') {
            previewEventsReady = true
            retryDelay = 1_000
            // The stream does not replay events missed before subscribing.
            observedPreviews.clear()
            for (const id of thumbnailWatches.peek().keys())
              refreshWatchedPreview(id)
          } else if (previewEventsReady) {
            refreshWatchedPreview(event.projectId)
          }
        })
      } catch (error) {
        if (signal.aborted) return
        if (
          error instanceof CloudApiError &&
          [401, 403, 404].includes(error.status)
        )
          return
      } finally {
        if (!signal.aborted) previewEventsReady = false
      }
      if (signal.aborted) return
      reconnect = setTimeout(() => void connect(), retryDelay)
      retryDelay = Math.min(30_000, retryDelay * 2)
    }
    void connect()
    return () => {
      previewEventsReady = false
      previewEventScope = undefined
      observedPreviews.clear()
      clearTimeout(reconnect)
      scope.abort()
    }
  })
  const pollPendingPreview = (project: RemoteProjectSummary) => {
    const version = thumbnailVersion(project)
    if (pendingPreviews.get(project.id)?.version === version) return
    clearPendingPreview(project.id)
    const pending: { version: string; timer?: ReturnType<typeof setTimeout> } =
      { version }
    pendingPreviews.set(project.id, pending)
    const stillWatching = () =>
      !disposed &&
      pendingPreviews.get(project.id) === pending &&
      thumbnailWatches.peek().has(project.id)
    // Wait for the event when connected, then check in case it was missed.
    // Poll only for observed cards and stop after a bounded wait.
    const schedule = (attempt: number) => {
      if (!stillWatching() || attempt >= 8) return
      pending.timer = setTimeout(
        () => {
          if (!stillWatching()) return
          const scope = previewEventScope
          void checkPreview(project.id)
            .then((isPending) => {
              if (scope !== previewEventScope) schedule(attempt)
              else if (isPending) schedule(attempt + 1)
            })
            .catch((error: unknown) => {
              if (!stillWatching()) return
              reportRejection(error)
              schedule(attempt + 1)
            })
        },
        previewEventsReady ? 10_000 : Math.min(1_000 * 2 ** attempt, 10_000)
      )
    }
    schedule(0)
  }
  let stopThumbnailWatcher = () => {}
  queueMicrotask(() => {
    if (disposed) return
    stopThumbnailWatcher = effect(() => {
      const watched = thumbnailWatches.value
      const visible = new Set(projects.value.map((project) => project.id))
      const disconnected = offline.value
      for (const id of thumbnails.peek().keys())
        if (
          !visible.has(id) ||
          thumbnailVersions.get(id)?.owner !== config().accountId
        ) {
          const next = new Map(thumbnails.peek())
          next.delete(id)
          thumbnails.value = next
          thumbnailVersions.delete(id)
        }
      for (const id of pendingPreviews.keys())
        if (disconnected || !watched.has(id) || !visible.has(id))
          clearPendingPreview(id)
      if (disconnected) return
      for (const project of projects.value) {
        if (!watched.has(project.id)) continue
        if (project.preview_status === 'pending') {
          pollPendingPreview(project)
          continue
        }
        clearPendingPreview(project.id)
        loadThumbnail(project)
      }
    })
  })
  const withFileOperations = async <T>(
    backing: IZooDesignStudioFS,
    run: (operations: FileOperationsRegistryService) => Promise<T>
  ) => {
    const scoped = createFileOperationsScheduler(backing)
    try {
      return await run(scoped.operations)
    } finally {
      await scoped.dispose()
    }
  }
  const cloud = {
    ...fileSystem,
    projects,
    thumbnails,
    watchThumbnail: (id: string) => {
      thumbnailWatches.value = new Map(thumbnailWatches.peek()).set(
        id,
        (thumbnailWatches.peek().get(id) ?? 0) + 1
      )
      if (previewEventsReady && !observedPreviews.has(id))
        refreshWatchedPreview(id)
      let watching = true
      return () => {
        if (!watching) return
        watching = false
        const next = new Map(thumbnailWatches.peek())
        const count = (next.get(id) ?? 1) - 1
        if (count) next.set(id, count)
        else next.delete(id)
        thumbnailWatches.value = next
      }
    },
    batch: <T>(
      path: string,
      run: (operations: FileOperationsRegistryService) => Promise<T>
    ) => fileSystem.batch(path, (memory) => withFileOperations(memory, run)),
    getProjectStatus: async (id: string) =>
      (await loadPublication()).getCloudPublicationStatus(id, config().token),
    getProjectStatuses: async () =>
      (await loadPublication()).getCloudPublicationStatuses(config().token),
    downloadProjectById: async (id: string) =>
      (
        await import('@src/lib/cloudProjects/runtime/project')
      ).downloadProjectById(id),
    getProjectNameById: async (id: string) =>
      (
        await import('@src/lib/cloudProjects/runtime/project')
      ).getProjectNameById(id),
    getPublicationDetails: async (
      args: Parameters<typeof Publication.getPublicationDetails>[0]
    ) => (await loadPublication()).getPublicationDetails(args),
    /** Serialize publication with cloud writes and acknowledge only the uploaded project snapshot. */
    publishProject: async ({
      projectId,
      token,
      submission,
      validate,
    }: {
      projectId: string
      token: string
      submission: ProjectPublishSubmission
      validate: (files: ProjectArchiveFile[]) => Promise<Error | undefined>
    }) => {
      const account = config().accountId
      const accountMatches = () =>
        config().accountId === account && config().token === token
      if (!accountMatches())
        return new Error('The cloud account changed before publication.')
      return fileSystem.withProject(projectId, (snapshot) =>
        withFileOperations(snapshot.backing, async (operations) => {
          const projectPath = fileSystem.pathFor(projectId)
          const files = await collectProjectFilesForUpload({
            fileOperations: operations,
            projectRoot: projectPath,
          })
          const invalid = await validate(files)
          if (invalid) return invalid
          const configFile = files.find(
            (file) => file.relativePath === PROJECT_SETTINGS_FILE_NAME
          )
          if (
            !configFile ||
            getProjectTitleFromProjectTomlContents(
              new TextDecoder().decode(configFile.data)
            ) !== submission.title.trim()
          )
            return new Error(
              'The project title changed while preparing publication. Try again.'
            )
          const publication = await loadPublication()
          if (!accountMatches())
            return new Error('The cloud account changed before publication.')
          const result = await publication.publishProjectFiles({
            token,
            projectPath,
            files,
            remoteProjectId: projectId,
            expectedRevision: String(snapshot.remote.revision),
            deletedPaths: snapshot.deletedPaths,
            submission,
          })
          if (!result.uploaded) return false
          await snapshot.acknowledge().catch(reportRejection)
          return result.published
        })
      )
    },
    publishCurrentProject: async (args: PublishCurrentProjectArgs) => {
      const id =
        args.remoteProjectId ??
        (args.project?.path ? fileSystem.idFor(args.project.path) : undefined)
      if (!id)
        return Promise.reject(
          new Error('A cloud project must be open before publishing.')
        )
      return fileSystem.withProject(id, (snapshot) =>
        withFileOperations(snapshot.backing, async (fileOperations) => {
          const publication = await loadPublication()
          const result = await publication.publishCurrentProject({
            ...args,
            fileOperations,
            remoteProjectId: id,
            expectedRevision: String(snapshot.remote.revision),
            deletedPaths: snapshot.deletedPaths,
          })
          if (result) await snapshot.acknowledge()
          return result
        })
      )
    },
    getCurrentProjectPublicationDetails: async (
      args: Parameters<
        typeof Publication.getCurrentProjectPublicationDetails
      >[0]
    ) => {
      const publication = await loadPublication()
      return publication.getCurrentProjectPublicationDetails(args)
    },
  }
  const mount: FileOperationsMount = {
    root: fileSystem.root,
    batch: cloud.batch,
    operations: {
      ...scheduler.operations,
      // Naming requires an acknowledged mutation. Unlike text saves, a conflict
      // must reject rather than adopt a different snapshot as a successful move.
      createFile: (path, contents) => {
        const owned =
          typeof contents === 'string' ? contents : new Uint8Array(contents)
        return fileSystem.batch(
          path,
          (memory) =>
            withFileOperations(memory, (operations) =>
              operations.createFile(path, owned)
            ),
          { rollbackOnFailure: true }
        )
      },
      rename: (source, destination) =>
        fileSystem.idFor(source) !== fileSystem.idFor(destination)
          ? Promise.reject(new Error('Rename cannot cross cloud projects.'))
          : fileSystem.batch(
              source,
              (memory) =>
                withFileOperations(memory, (operations) =>
                  operations.rename(source, destination)
                ),
              { rollbackOnFailure: true }
            ),
      // Move may issue mkdir, rename, or copy/remove. Persist the whole operation
      // once so a failed acknowledgement cannot be mistaken for rename failure.
      move: (source: string, destination: string) =>
        fileSystem.idFor(source) !== fileSystem.idFor(destination)
          ? Promise.reject(new Error('Move cannot cross cloud projects.'))
          : fileSystem.batch(source, (memory) =>
              withFileOperations(memory, (operations) =>
                operations.move(source, destination)
              )
            ),
      pending: async () =>
        (await scheduler.operations.pending()) + fileSystem.pending(),
    },
  }
  return {
    cloud,
    mount,
    dispose: async () => {
      disposed = true
      stopPreviewEvents()
      stopThumbnailWatcher()
      globalThis.window?.removeEventListener('online', updateNetwork)
      globalThis.window?.removeEventListener('offline', updateNetwork)
      for (const id of pendingPreviews.keys()) clearPendingPreview(id)
      await fileSystem.detach()
      await scheduler.dispose()
    },
  }
}

export type CloudStorageService = ReturnType<
  typeof createCloudProjectsServices
>['cloud']
