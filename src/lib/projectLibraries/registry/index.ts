import { getRelativePathIfContained } from '@src/lib/paths'
import { rememberVisits } from '@src/lib/projectLibraries/registry/visits'
import { knownProjects } from '@src/lib/knownProjects/registry'
import { computed, effect, signal } from '@preact/signals-core'
import { writeProjectTitleToProjectToml } from '@src/lib/desktop'
import {
  ExpectedFileOperationError,
  type FileOperationRisk,
  reportFileOperationError,
} from '@src/lib/fileSystem/operationErrors'
import fsZds from '@src/lib/fs-zds'
import { getHomeProjectDisplayName } from '@src/lib/homeProjects'
import { duplicateProjectInDirectory } from '@src/lib/projectDuplication'
import {
  CLOUD_PROJECT_LIBRARY_TYPE,
  DIRECTORY_PROJECT_LIBRARY_TYPE,
  getDefaultProjectLibrarySettings,
  type ProjectLibrary,
  projectLibrariesFromSettings,
} from '@src/lib/projectLibraries'
import {
  type DirectoryProjectSummary,
  readKnownProjects,
  readProjectsFromProjectDirectory,
} from '@src/lib/projectLibraries/directoryScanner'
import {
  cloneProjectIntoLocalDirectory,
  createProjectInLocalDirectory,
} from '@src/lib/projectLibraries/operations'
import { projectLibraryRealizationFromProject } from '@src/lib/projectLibraries/realizations'
import {
  invalidateProjectLibraryRealizations,
  type ProjectLibraryRealizationsInvalidationSnapshot,
  readProjectLibraryRealizationInvalidationForLibrary,
  readProjectLibraryRealizationsInvalidation,
} from '@src/lib/projectLibraries/registry/invalidation'
import projectLibrariesRegistryService from '@src/lib/projectLibraries/registry/service'
import { projectLibrariesSettingsContribution } from '@src/lib/projectLibraries/settings/setting'
import { reportRejection } from '@src/lib/trap'
import { uuidv4 } from '@src/lib/utils'
import { observations as fileOperationsObservations } from '@src/registry/contracts/fileOperations'
import {
  type HomeProjectEntry,
  homeProjectLoadingLibraryIdsFacet,
  homeProjectSettledLibraryIdsFacet,
} from '@src/registry/contracts/homeProjects'
import {
  observations as projectLibrariesObservations,
  type ProjectLibraryOperation,
  type ProjectLibraryRealizationContribution,
  type ProjectLibraryRealizationsService,
  type ProjectLibraryTypeContribution,
  type ProjectLibraryTypeOperations,
  projectLibraryRealizationsFacet,
  projectLibraryRealizationsService,
  projectLibrarySettingDefaultPoliciesFacet,
  projectLibraryTypesFacet,
} from '@src/lib/projectLibraries/registry/contract'
import {
  observations as settingsObservations,
  settingsFacet,
} from '@src/registry/contracts/settings'
import { observations as wasmObservations } from '@src/registry/contracts/wasm'
import {
  factory as defineFactory,
  contribute,
  type InputOf,
  provide,
  type Factory,
} from 'plankton'
type ProjectLibraryInvalidationGeneration = {
  global: number
  library: number
}

/** Inputs whose change requires one configured library to be rediscovered. */
type ConfiguredProjectLibraryScanInput = {
  library: ProjectLibrary
  readRealizations?: ProjectLibraryTypeContribution['readRealizations']
  invalidation: ProjectLibraryInvalidationGeneration
}
type ConfiguredProjectLibraryScanState = {
  input: ConfiguredProjectLibraryScanInput
  abortController?: AbortController
  settled: boolean
  realizations: ProjectLibraryRealizationContribution[]
}
function configuredProjectLibraryScanInputIsEqual(
  left: ConfiguredProjectLibraryScanInput | undefined,
  right: ConfiguredProjectLibraryScanInput
) {
  return (
    left !== undefined &&
    left.invalidation.global === right.invalidation.global &&
    left.invalidation.library === right.invalidation.library &&
    configuredProjectLibrarySourceIsEqual(left, right)
  )
}
function configuredProjectLibrarySourceIsEqual(
  left: ConfiguredProjectLibraryScanInput | undefined,
  right: ConfiguredProjectLibraryScanInput
) {
  if (!left) return false
  const previous = left.library
  const library = right.library
  return (
    left.readRealizations === right.readRealizations &&
    previous.id === library.id &&
    previous.title === library.title &&
    previous.path === library.path &&
    previous.type === library.type &&
    previous.source === library.source &&
    previous.order === library.order &&
    previous.organizationId === library.organizationId
  )
}
function warnMissingProjectLibraryTypeHandler(
  library: ProjectLibrary,
  warnedMissingTypeLibraryIds: Set<string>
) {
  if (warnedMissingTypeLibraryIds.has(library.id)) {
    return
  }
  warnedMissingTypeLibraryIds.add(library.id)
  console.warn(
    `Configured project library "${library.title}" (${library.id}) has no registered "${library.type}" type handler; its projects cannot be listed.`
  )
}

/**
 * Reads one configured library for one discovery pass. The result is still only
 * a set of local observations; the ValueSpec combiner later merges observations
 * of the same normalized path. Cloud entries are contributed from the server.
 */
async function readConfiguredProjectLibraryRealizations({
  library,
  readRealizations,
  signal,
  onProgress,
}: {
  library: ProjectLibrary
  readRealizations: NonNullable<
    ProjectLibraryTypeContribution['readRealizations']
  >
  signal: AbortSignal
  onProgress?: (realizations: ProjectLibraryRealizationContribution[]) => void
}): Promise<ProjectLibraryRealizationContribution[] | undefined> {
  try {
    return await readRealizations({
      library,
      signal,
      onProgress,
    })
  } catch (error) {
    if (!signal.aborted) {
      reportRejection(error)
    }
    return undefined
  }
}
const PROJECT_LIBRARY_WATCH_DEBOUNCE_MS = 750
const PROJECT_LIBRARY_WATCH_SETTLED_RESCAN_MS = 3000
type ProjectLibraryWatchTarget = {
  path: string
  normalizedPath: string
  libraryIds: readonly string[]
}
type ProjectLibraryWatchPathScope =
  | 'outside'
  | 'root'
  | 'immediate-child'
  | 'nested-child'
function normalizeProjectLibraryWatchPath(path: string) {
  return path.trim().replaceAll('\\', '/').replace(/\/+$/g, '')
}
function projectLibraryWatchTargetsFromLibraries(
  libraries: readonly ProjectLibrary[]
): ProjectLibraryWatchTarget[] {
  const targetsByPath = new Map<string, ProjectLibraryWatchTarget>()
  for (const library of libraries) {
    if (library.type === CLOUD_PROJECT_LIBRARY_TYPE) continue
    const path = library.path.trim()
    const normalizedPath = normalizeProjectLibraryWatchPath(path)
    if (!path || !normalizedPath || normalizedPath === fsZds.sep) {
      continue
    }
    const previousTarget = targetsByPath.get(normalizedPath)
    targetsByPath.set(normalizedPath, {
      path: previousTarget?.path ?? path,
      normalizedPath,
      libraryIds: [...(previousTarget?.libraryIds ?? []), library.id],
    })
  }
  return Array.from(targetsByPath.values()).toSorted((left, right) =>
    left.normalizedPath.localeCompare(right.normalizedPath)
  )
}

/**
 * Classifies a file-watch event path relative to one configured library root.
 * Discovery only needs root and immediate-child events because each direct
 * child may be a local project realization; deeper file events belong to an
 * already-known realization and should not trigger a full library rescan.
 */
function projectLibraryWatchPathScope(
  targetPath: string,
  libraryPath: string
): ProjectLibraryWatchPathScope {
  const normalizedTargetPath = normalizeProjectLibraryWatchPath(targetPath)
  const normalizedLibraryPath = normalizeProjectLibraryWatchPath(libraryPath)
  if (normalizedTargetPath === normalizedLibraryPath) {
    return 'root'
  }
  const libraryPrefix = `${normalizedLibraryPath}/`
  if (!normalizedTargetPath.startsWith(libraryPrefix)) {
    return 'outside'
  }
  const relativePath = normalizedTargetPath.slice(libraryPrefix.length)
  return relativePath.includes('/') ? 'nested-child' : 'immediate-child'
}
const PROJECT_LIBRARY_REALIZATION_INVALIDATION_EVENT_TYPES = new Set([
  'add',
  'addDir',
  'change',
  'unlink',
  'unlinkDir',
])
function shouldInvalidateProjectLibraryRealizationsForWatchEvent(
  eventType: string,
  targetPath: string,
  libraryPath: string
) {
  if (!PROJECT_LIBRARY_REALIZATION_INVALIDATION_EVENT_TYPES.has(eventType)) {
    return false
  }
  const pathScope = projectLibraryWatchPathScope(targetPath, libraryPath)
  return pathScope === 'root' || pathScope === 'immediate-child'
}
function watchConfiguredProjectLibraries({
  libraries,
  onInvalidateLibrary,
}: {
  libraries: readonly ProjectLibrary[]
  onInvalidateLibrary: (libraryId: string) => void
}) {
  if (typeof window === 'undefined' || !window.electron) {
    return () => {}
  }
  const targets = projectLibraryWatchTargetsFromLibraries(libraries)
  const timersByLibraryId = new Map<string, ReturnType<typeof setTimeout>>()
  const settledTimersByLibraryId = new Map<
    string,
    ReturnType<typeof setTimeout>
  >()
  const watcherKeysByPath = new Map<string, string>()
  const scheduleInvalidation = (libraryId: string) => {
    clearTimeout(timersByLibraryId.get(libraryId))
    timersByLibraryId.set(
      libraryId,
      setTimeout(() => {
        timersByLibraryId.delete(libraryId)
        onInvalidateLibrary(libraryId)
      }, PROJECT_LIBRARY_WATCH_DEBOUNCE_MS)
    )
  }
  const scheduleSettledInvalidation = (libraryId: string) => {
    clearTimeout(settledTimersByLibraryId.get(libraryId))
    settledTimersByLibraryId.set(
      libraryId,
      setTimeout(() => {
        settledTimersByLibraryId.delete(libraryId)
        onInvalidateLibrary(libraryId)
      }, PROJECT_LIBRARY_WATCH_SETTLED_RESCAN_MS)
    )
  }
  for (const target of targets) {
    const watcherKey = `project-library-realizations:${uuidv4()}`
    watcherKeysByPath.set(target.path, watcherKey)
    window.electron.watchFileOn(
      target.path,
      watcherKey,
      (eventType, targetPath) => {
        if (
          !shouldInvalidateProjectLibraryRealizationsForWatchEvent(
            eventType,
            targetPath,
            target.path
          )
        ) {
          return
        }
        for (const libraryId of target.libraryIds) {
          scheduleInvalidation(libraryId)
          if (eventType === 'addDir') {
            // The project folder event can arrive before its contents. A
            // settled follow-up catches slower external copies even if their
            // metadata event is unavailable.
            scheduleSettledInvalidation(libraryId)
          }
        }
      },
      {
        depth: 0,
      }
    )
  }
  return () => {
    for (const timer of timersByLibraryId.values()) {
      clearTimeout(timer)
    }
    for (const timer of settledTimersByLibraryId.values()) {
      clearTimeout(timer)
    }
    for (const [path, watcherKey] of watcherKeysByPath) {
      window.electron?.watchFileOff(path, watcherKey)
    }
  }
}

/**
 * Discovery signal for configured project libraries, including the default
 * directory library. This layer owns local realization discovery and library
 * membership only; cloud identity and duplicate policy are handled by cloudSync.
 */
const configuredProjectLibraryRealizations: Factory = defineFactory({
  dependencies: {
    known: knownProjects,
    settings: settingsObservations,
    projectLibraries: projectLibrariesObservations,
  },
  key: 'project-libraries.configured-realizations',
  create: ({
    known,
    settings: settingsInputs,
    projectLibraries: projectLibrariesInputs,
  }) => {
    const currentSettings = computed(
      () => settingsInputs.settingsService.current.value?.current.value
    )
    const libraryTypes = projectLibrariesInputs.projectLibraryTypesFacet
    const realizations = signal<ProjectLibraryRealizationContribution[]>([])
    const warnedMissingTypeLibraryIds = new Set<string>()
    const scanStates = new Map<string, ConfiguredProjectLibraryScanState>()
    const loadingLibraryIds = signal<readonly string[]>([])
    const settledLibraryIds = signal<readonly string[]>([])
    let disposed = false
    let owner: typeof known.value | undefined
    let currentLibraryIds: readonly string[] = []
    const updateRealizations = () => {
      settledLibraryIds.value = currentLibraryIds.filter((libraryId) => {
        const state = scanStates.get(libraryId)
        // Cloud discovery is owned by its server listing, not this empty local scan.
        return (
          state &&
          state.input.library.type !== CLOUD_PROJECT_LIBRARY_TYPE &&
          state.settled
        )
      })
      loadingLibraryIds.value = currentLibraryIds.filter((libraryId) =>
        Boolean(scanStates.get(libraryId)?.abortController)
      )
      realizations.value = currentLibraryIds.flatMap(
        (libraryId) => scanStates.get(libraryId)?.realizations ?? []
      )
    }
    const scanLibrary = (
      library: ProjectLibrary,
      readRealizations: ProjectLibraryTypeContribution['readRealizations'],
      invalidation: ProjectLibraryRealizationsInvalidationSnapshot
    ) => {
      /**
       * Cached scan state is the active discovery cache entry for this library.
       * It lets unchanged inputs skip redundant rescans, aborts stale in-flight
       * reads when a new scan replaces them, keeps existing realizations visible
       * while the same library source refreshes, and gives async completions a
       * stable identity check before they publish results.
       */
      const cachedScan = scanStates.get(library.id)
      const input: ConfiguredProjectLibraryScanInput = {
        library,
        readRealizations,
        invalidation: readProjectLibraryRealizationInvalidationForLibrary(
          invalidation,
          library.id
        ),
      }
      if (configuredProjectLibraryScanInputIsEqual(cachedScan?.input, input)) {
        return
      }
      cachedScan?.abortController?.abort()
      if (!readRealizations) {
        warnMissingProjectLibraryTypeHandler(
          library,
          warnedMissingTypeLibraryIds
        )
        scanStates.set(library.id, {
          input,
          settled: true,
          realizations: [],
        })
        return
      }
      const abortController = new AbortController()
      const sameSource = configuredProjectLibrarySourceIsEqual(
        cachedScan?.input,
        input
      )
      const state: ConfiguredProjectLibraryScanState = {
        input,
        abortController,
        settled: sameSource && (cachedScan?.settled ?? false),
        realizations: sameSource ? (cachedScan?.realizations ?? []) : [],
      }
      scanStates.set(library.id, state)
      const isCurrent = () =>
        !disposed &&
        !abortController.signal.aborted &&
        state.abortController === abortController &&
        scanStates.get(library.id) === state
      void readConfiguredProjectLibraryRealizations({
        library,
        readRealizations,
        signal: abortController.signal,
        onProgress: state.realizations.length
          ? undefined
          : (observations) => {
              if (!isCurrent()) return
              state.realizations = observations
              updateRealizations()
            },
      }).then((nextRealizations) => {
        if (!isCurrent()) return
        state.abortController = undefined
        state.settled = true
        state.realizations = nextRealizations ?? state.realizations
        updateRealizations()
      })
    }
    return {
      start: () =>
        effect(() => {
          // Switching accounts must discard the previous rows even while
          // the new account's personal directory is still loading.
          if (owner !== known.value) {
            owner = known.value
            for (const [id, state] of scanStates) {
              if (state.input.library.type !== DIRECTORY_PROJECT_LIBRARY_TYPE)
                continue
              state.abortController?.abort()
              scanStates.delete(id)
            }
          }
          const settings = currentSettings.value
          const typeById = libraryTypes.value
          const invalidation = readProjectLibraryRealizationsInvalidation()
          const libraries = settings
            ? projectLibrariesFromSettings(
                settings.app.libraries.current,
                typeById
              )
            : []
          const activeLibraryIds = new Set(
            libraries.map((library) => library.id)
          )
          currentLibraryIds = libraries.map((library) => library.id)
          for (const [libraryId, state] of scanStates) {
            if (!activeLibraryIds.has(libraryId)) {
              state.abortController?.abort()
              scanStates.delete(libraryId)
            }
          }
          libraries.forEach((library) => {
            scanLibrary(
              library,
              typeById.get(library.type)?.readRealizations,
              invalidation
            )
          })
          updateRealizations()
        }),
      items: [
        contribute(
          homeProjectSettledLibraryIdsFacet,
          () => settledLibraryIds.value,
          {
            key: 'project-libraries.settled',
          }
        ),
        contribute(
          homeProjectLoadingLibraryIdsFacet,
          () => loadingLibraryIds.value,
          {
            key: 'project-libraries.loading',
          }
        ),
        contribute(projectLibraryRealizationsFacet, () => realizations.value, {
          key: 'project-libraries.configured-realizations',
        }),
      ],
      dispose: () => {
        disposed = true
        for (const state of scanStates.values()) {
          state.abortController?.abort()
        }
      },
    }
  },
})
const projectLibraryRealizationsRegistryService = [
  provide(projectLibraryRealizationsService, {
    invalidate: invalidateProjectLibraryRealizations,
    watchConfiguredLibraries: ({ libraries }) => {
      const dispose = watchConfiguredProjectLibraries({
        libraries,
        onInvalidateLibrary: (libraryId) =>
          invalidateProjectLibraryRealizations({
            libraryId,
          }),
      })
      for (const libraryId of new Set(libraries.map(({ id }) => id))) {
        invalidateProjectLibraryRealizations({
          libraryId,
        })
      }
      return dispose
    },
  } satisfies ProjectLibraryRealizationsService),
]
function getProjectCloneSource({ project }: { project: HomeProjectEntry }) {
  if (!project.localProjectPath || !project.readWriteAccess) {
    return undefined
  }
  return {
    localProjectPath: project.localProjectPath,
    localProjectName:
      project.localProjectName ?? fsZds.basename(project.localProjectPath),
    defaultFile: project.defaultFile,
  }
}
type DirectoryProjectOperationReport = {
  operation: string
  risk: FileOperationRisk
}
async function runReportedDirectoryProjectOperation<T>({
  run,
  ...report
}: DirectoryProjectOperationReport & {
  run: () => Promise<T> | T
}): Promise<T> {
  try {
    return await run()
  } catch (error) {
    reportFileOperationError({
      error,
      source: 'DirectoryProjectLibrary',
      ...report,
    })
    return Promise.reject(error)
  }
}
function withReportedDirectoryProjectOperation<
  Input extends {
    library: ProjectLibrary
  },
  Result,
>(
  operation: ProjectLibraryOperation<Input, Result>,
  report: DirectoryProjectOperationReport
): ProjectLibraryOperation<Input, Result> {
  return {
    ...operation,
    run: (input) =>
      runReportedDirectoryProjectOperation({
        ...report,
        run: () => operation.run(input),
      }),
  }
}
function withReportedDirectoryProjectOperations(
  operations: ProjectLibraryTypeOperations
): ProjectLibraryTypeOperations {
  const report = <
    Input extends {
      library: ProjectLibrary
    },
    Result,
  >(
    operation: ProjectLibraryOperation<Input, Result> | undefined,
    metadata: DirectoryProjectOperationReport
  ) =>
    operation
      ? withReportedDirectoryProjectOperation(operation, metadata)
      : undefined
  return {
    ...operations,
    createProject: report(operations.createProject, {
      operation: 'create project',
      risk: 'write',
    }),
    duplicateProject: report(operations.duplicateProject, {
      operation: 'duplicate project',
      risk: 'write',
    }),
    renameProject: report(operations.renameProject, {
      operation: 'rename project',
      risk: 'write',
    }),
    deleteProject: report(operations.deleteProject, {
      operation: 'delete project',
      risk: 'destructive',
    }),
    cloneProjectTo: report(operations.cloneProjectTo, {
      operation: 'duplicate project',
      risk: 'write',
    }),
  }
}
function reportDirectoryProjectStatFailures({
  error,
  count,
}: {
  error: unknown
  count: number
}) {
  reportFileOperationError({
    error,
    operation: 'list projects',
    risk: 'read',
    source: 'DirectoryProjectLibrary',
    dedupeKey: 'DirectoryProjectLibrary:listProjects:stat_project',
    extra: {
      phase: 'stat_project',
      skippedProjectCount: count,
    },
  })
}
const directoryProjectLibraryType: Factory = defineFactory({
  dependencies: {
    fileOperations: fileOperationsObservations,
    known: knownProjects,
    settings: settingsObservations,
    libraries: projectLibrariesObservations,
    wasm: wasmObservations,
  },
  key: 'project-libraries.directory-library-type',
  create: ({
    known: currentProjects,
    settings,
    libraries,
    fileOperations: fileOperationsInputs,
    wasm: wasmInputs,
  }) => {
    const fileOperations = () =>
      fileOperationsInputs.fileOperationsService.required()
    const getWasmPromise = () =>
      wasmInputs.wasmPromiseFacet.value ??
      new ExpectedFileOperationError('Missing WASM promise registry value.')
    /** A known folder may appear under several configured directory roots. */
    const refreshPaths = (paths: readonly string[]) => {
      const configured = settings.settingsService.current.value?.current.value
      if (!configured) return
      for (const root of projectLibrariesFromSettings(
        configured.app.libraries.current
      )) {
        if (
          root.type === DIRECTORY_PROJECT_LIBRARY_TYPE &&
          paths.some((path) => getRelativePathIfContained(root.path, path))
        ) {
          invalidateProjectLibraryRealizations({ libraryId: root.id })
        }
      }
    }
    const operations: ProjectLibraryTypeOperations = {
      discover: {
        run: async ({ library, signal }) => {
          const known = currentProjects.peek()
          const found = await readProjectsFromProjectDirectory({
            fileOperations: fileOperations(),
            projectDirectoryPath: library.path,
            signal,
            onProjectStatFailures: reportDirectoryProjectStatFailures,
          })
          signal.throwIfAborted()
          await known.remember(found.map((project) => project.path))
          if (currentProjects.peek() !== known) return found.length
          refreshPaths(found.map((project) => project.path))
          // The command bar still consumes the active directory's listing.
          if (
            libraries.projectLibrariesService.current.value
              ?.projectDirectoryPath === library.path
          ) {
            await fileOperationsInputs.projectOperationsService.current.value
              ?.listProjects(library.path)
              .catch(reportRejection)
          }
          return found.length
        },
      },
      refresh: {
        run: ({ library }) => {
          invalidateProjectLibraryRealizations({ libraryId: library.id })
          return undefined
        },
      },
      createProject: {
        run: async ({
          library,
          requestedProjectName,
          requestedProjectTitle,
          initialKclFile,
          initialProject,
        }) => {
          const known = currentProjects.peek()
          const wasmInstancePromise = getWasmPromise()
          if (wasmInstancePromise instanceof Error) {
            return Promise.reject(wasmInstancePromise)
          }
          const project = await createProjectInLocalDirectory({
            fileOperations: fileOperations(),
            projectDirectoryPath: library.path,
            requestedProjectName,
            requestedProjectTitle,
            wasmInstancePromise,
            initialKclFile,
            initialProject,
          })
          await known.remember([project.path]).catch(reportRejection)
          refreshPaths([project.path])
          return { ...project, address: { type: 'local', path: project.path } }
        },
      },
      openProject: {
        run: ({ project }) => {
          if (!project.readWriteAccess || !project.defaultFile) {
            return undefined
          }
          return {
            address: {
              type: 'local',
              path:
                project.localProjectPath ?? fsZds.dirname(project.defaultFile),
            },
            defaultFile: project.defaultFile,
          }
        },
      },
      duplicateProject: {
        run: async ({ library, project }) => {
          if (!project.localProjectName || !project.localProjectPath) {
            return undefined
          }
          const known = currentProjects.peek()
          const wasmInstancePromise = getWasmPromise()
          if (wasmInstancePromise instanceof Error) {
            return Promise.reject(wasmInstancePromise)
          }
          const result = await duplicateProjectInDirectory({
            fileOperations: fileOperations(),
            source: {
              directoryName: project.localProjectName,
              displayName: getHomeProjectDisplayName(project),
              path: project.localProjectPath,
            },
            projectDirectoryPath: library.path,
            requestedProjectTitle: getHomeProjectDisplayName(project),
            wasmInstance: await wasmInstancePromise,
          })
          await known
            .remember([fsZds.join(library.path, result.name)])
            .catch(reportRejection)
          refreshPaths([fsZds.join(library.path, result.name)])
          return result
        },
      },
      renameProject: {
        run: async ({ project, requestedName }) => {
          if (!project.localProjectPath || !project.readWriteAccess) {
            return
          }
          await writeProjectTitleToProjectToml(
            fileOperations(),
            project.localProjectPath,
            requestedName
          )
          refreshPaths([project.localProjectPath])
        },
      },
      deleteProject: {
        run: async ({ project }) => {
          if (!project.localProjectPath || !project.readWriteAccess) {
            return
          }
          const known = currentProjects.peek()
          await fileOperations().remove(project.localProjectPath)
          await known.forget(project.localProjectPath).catch(reportRejection)
          refreshPaths([project.localProjectPath])
        },
      },
      cloneProjectFrom: {
        canCloneProject: ({ project }) =>
          Boolean(project.localProjectPath && project.readWriteAccess),
        run: ({ project }) =>
          getProjectCloneSource({
            project,
          }),
      },
      cloneProjectTo: {
        run: async ({ library, source, project, requestedProjectTitle }) => {
          const known = currentProjects.peek()
          const wasmInstancePromise = getWasmPromise()
          if (wasmInstancePromise instanceof Error)
            return Promise.reject(wasmInstancePromise)
          const result = await cloneProjectIntoLocalDirectory({
            fileOperations: fileOperations(),
            projectDirectoryPath: library.path,
            sourceProjectPath: source.localProjectPath,
            sourceProjectName: source.localProjectName,
            files: source.files,
            defaultFile: source.defaultFile,
            requestedProjectTitle:
              requestedProjectTitle ?? getHomeProjectDisplayName(project),
            wasmInstancePromise,
          })
          await known.remember([result.localProjectPath]).catch(reportRejection)
          refreshPaths([result.localProjectPath])
          return {
            ...result,
            address: { type: 'local', path: result.localProjectPath },
          }
        },
      },
    }
    const _projectLibraryTypesContribution: InputOf<
      typeof projectLibraryTypesFacet
    > = {
      type: DIRECTORY_PROJECT_LIBRARY_TYPE,
      title: 'Directory',
      icon: 'folder',
      order: 0,
      /**
       * Directory libraries return concrete folders on disk. Any cloud
       * project ID found in project metadata is carried as an observation,
       * not used here to merge or discard local realizations.
       */
      readRealizations: async ({ library, signal, onProgress }) => {
        return runReportedDirectoryProjectOperation({
          operation: 'list projects',
          risk: 'read',
          run: async () => {
            const toRealization = (project: DirectoryProjectSummary) =>
              projectLibraryRealizationFromProject(project, library)
            const projects = await readKnownProjects({
              known: currentProjects.peek(),
              fileOperations: fileOperations(),
              projectDirectoryPath: library.path,
              signal,
              onProgress: onProgress
                ? (projects) => onProgress(projects.map(toRealization))
                : undefined,
              onProjectStatFailures: reportDirectoryProjectStatFailures,
            })
            return projects.map(toRealization)
          },
        })
      },
      operations: withReportedDirectoryProjectOperations(operations),
    } satisfies InputOf<typeof projectLibraryTypesFacet>
    return {
      items: [
        contribute(
          projectLibraryTypesFacet,
          () => _projectLibraryTypesContribution
        ),
      ],
    }
  },
})
const _projectLibrarySettingDefaultPoliciesContribution: InputOf<
  typeof projectLibrarySettingDefaultPoliciesFacet
> = {
  id: 'project-libraries.directory-library-default-policy',
  priority: 0,
  /**
   * Product policy: the directory library owns the legacy default project
   * directory fallback. Other library systems can contribute
   * higher-priority policies without `loadAndValidateSettings()` knowing
   * about their storage type.
   */
  getDefaultLibraries: ({ legacyProjectDirectory, initialDefaultDir }) =>
    getDefaultProjectLibrarySettings(
      legacyProjectDirectory ?? initialDefaultDir
    ),
} satisfies InputOf<typeof projectLibrarySettingDefaultPoliciesFacet>
const directoryProjectLibraryDefaultPolicy = [
  contribute(
    projectLibrarySettingDefaultPoliciesFacet,
    () => _projectLibrarySettingDefaultPoliciesContribution
  ),
]
const projectLibrariesExtension = [
  rememberVisits,
  projectLibrariesRegistryService,
  configuredProjectLibraryRealizations,
  directoryProjectLibraryDefaultPolicy,
  directoryProjectLibraryType,
  projectLibraryRealizationsRegistryService,
  contribute(settingsFacet, () => projectLibrariesSettingsContribution),
]
export {
  invalidateProjectLibraryRealizations,
  readProjectLibraryRealizationsInvalidation,
}
export default projectLibrariesExtension
