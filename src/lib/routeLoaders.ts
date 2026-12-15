import { batch } from '@preact/signals-core'
import { projectSettingsService } from '@src/lib/settings/registry/contract'
import type { Project as NextProject } from '@src/lib/projectSession/next/types'
import fsZds from '@src/lib/fs-zds'
import { authService } from '@src/lib/auth/registry/contract'
import {
  cloudStorageService,
  type CloudStorageService,
} from '@src/lib/cloudProjects/registry/contract'

import { resolveProjectLocation } from '@src/lib/fileSystem/mounts'
import { reportRejection } from '@src/lib/trap'
import { projectFsManager } from '@src/lang/std/fileSystemManager'
import type { App } from '@src/lib/app'
import { FILE_EXT, PROJECT_ENTRYPOINT } from '@src/lib/constants'
import { getProjectInfo, isPathNotFoundError } from '@src/lib/desktop'
import {
  getFileRoute,
  getRouterSearchFromRequestUrl,
  PATHS,
  parseProjectRoute,
  safeEncodeForRouterPaths,
} from '@src/lib/paths'
import { getProjectLibraryOwnership } from '@src/lib/projectLibraryOwnership'
import { loadHomeProjects } from '@src/lib/routeLoaderUtils'
import { getOnboardingChildRoute } from '@src/lib/routeLoaderNavigation'
import { loadAndValidateSettings } from '@src/lib/settings/settingsUtils'
import type { HomeLoaderData } from '@src/lib/types'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import {
  projectLibrarySettingDefaultPoliciesFacet,
  projectLibrarySettingDefaultsFacet,
} from '@src/registry/contracts/projectLibraries'
import { settingsFacet } from '@src/registry/contracts/settings'
import type { LoaderFunction } from 'react-router-dom'
import { redirect } from 'react-router-dom'
import { waitFor } from 'xstate'
import {
  hasProjectShellFeature,
  waitForProjectShellSettled,
} from '@src/lib/projectSession/next/feature'
import { waitForUserFeaturesSettled } from '@src/machines/userFeaturesMachine'
import { readProject } from '@src/lib/projectSession/next/utils'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import {
  workspaceTabsService,
  navigationFacet,
} from '@src/lib/workspaces/registry/contract'
import {
  openProjectRouteEditor,
  projectRouteFile,
} from '@src/lib/projectSession/next/routeEditor'
import { isErr } from '@src/lib/trap'
import { isDesktop } from '@src/lib/isDesktop'
import { generateSignInUrl } from '@src/routes/utils'

function prepareProjectSessionSettings(
  app: App,
  project: NextProject,
  signal: AbortSignal
) {
  return app.registry.required(projectSettingsService).prepare(
    {
      name: project.contents.name,
      path: project.contents.path,
      readWriteAccess: project.metadata.readWriteAccess,
      cloudProjectId: project.storage?.projectId,
    },
    signal
  )
}

export const DEFAULT_WEB_PROJECT_NAME = 'demo-project'

function loadRouteSettings(
  app: App,
  wasmInstance: Awaited<App['wasmPromise']>,
  projectPath?: string
) {
  return loadAndValidateSettings(
    app.registry.required(fileOperationsService),
    wasmInstance,
    {
      defaultProjectLibraries: app.registry.get(
        projectLibrarySettingDefaultsFacet
      ),
      projectLibrarySettingDefaultPolicies: app.registry.get(
        projectLibrarySettingDefaultPoliciesFacet
      ),
      extensionSettings: app.registry.get(settingsFacet),
      projectPath,
      projectReadOnly: projectPath
        ? !app.projectSession.storageFor(projectPath).writeAvailability.peek()
            .writable
        : false,
    }
  )
}

/**
 * The base loader reroutes `/` to the home route.
 */
export const baseLoader =
  (_: { app: App }): LoaderFunction =>
  async ({ request }) => {
    const url = new URL(request.url)
    const routerSearch = getRouterSearchFromRequestUrl(
      request.url,
      Boolean(window.electron)
    )

    // Let another part of the system handle the "open with web/desktop"...
    if (!window.electron && url.searchParams.has('ask-open-desktop')) {
      return
    }

    return redirect(PATHS.HOME + routerSearch)
  }

/** Wait for the grant and its installed content before either route accesses resources. */
async function canOpenProjectShell(app: App, signal: AbortSignal) {
  await waitForUserFeaturesSettled(app.userFeatures.actor, undefined, signal)
  signal.throwIfAborted()
  if (!hasProjectShellFeature(app.userFeatures)) return false
  await waitForProjectShellSettled(app.registry, signal)
  return hasProjectShellFeature(app.userFeatures)
}

/** Open a cloud API ID through its memory mount, never as a local directory path. */
export const projectLoader =
  ({ app }: { app: App }): LoaderFunction =>
  async ({ request, params }) => {
    const id = params.id
    if (!id || id === '.' || id === '..' || /[\\/:]/.test(id))
      return Promise.reject(new Error('Expected a cloud project API ID'))
    const auth = app.registry.optional(authService)
    if (auth) {
      const state = await waitFor(
        auth.actor,
        (state) => !state.matches('checkIfLoggedIn'),
        { signal: request.signal }
      )
      request.signal.throwIfAborted()
      if (!isDesktop() && state.matches('loggedOut'))
        return redirect(generateSignInUrl(request.url))
    }
    const projectShellEnabled = await canOpenProjectShell(app, request.signal)
    const cloud = app.registry.required(cloudStorageService)
    if (!projectShellEnabled)
      return redirect(
        getFileRoute(cloud.pathFor(id)) + new URL(request.url).search
      )
    return loadProjectSession(app, request, { kind: 'cloud', id, cloud })
  }

/** Open a local directory through the same preparation and session lifetime as a cloud project. */
export const localLoader =
  ({ app }: { app: App }): LoaderFunction =>
  async ({ request, params }) => {
    if (!(await canOpenProjectShell(app, request.signal)))
      return redirect(PATHS.HOME)
    const { path } = params
    if (!path)
      return Promise.reject(new Error('No local directory path provided'))
    return loadProjectSession(app, request, { kind: 'local', path })
  }

/** Cloud sources resolve an API ID to a mount and retain its API identity; local sources already identify a directory. */
type ProjectRouteSource =
  | { kind: 'local'; path: string }
  | { kind: 'cloud'; id: string; cloud: CloudStorageService }

/** Prepare the project and its settings before replacing the active session or opening an editor. */
async function loadProjectSession(
  app: App,
  request: Request,
  source: ProjectRouteSource
) {
  const fileOperations = app.registry.required(fileOperationsService)
  const projects = app.registry.required(projectSessionService)
  const ownsServices = () =>
    hasProjectShellFeature(app.userFeatures) &&
    app.registry.optional(projectSessionService) === projects &&
    (source.kind === 'local' ||
      app.registry.optional(cloudStorageService) === source.cloud)
  request.signal.throwIfAborted()
  if (!ownsServices()) return redirect(PATHS.HOME)
  const retained = app.registry
    .optional(workspaceTabsService)
    ?.items.peek()
    .find((tab) => {
      if (tab.scope === 'global' || tab.opening.signal.aborted) return false
      const current = tab.opening.project.peek()
      return source.kind === 'cloud'
        ? current.storage?.projectId === source.id
        : !current.storage && current.contents.path === source.path
    })
  if (retained && retained.scope !== 'global') {
    const opening = retained.opening
    const project = opening.project.peek()
    const target = app.registry
      .get(navigationFacet)
      ?.map((reader) => reader.read(new URL(request.url)))
      .find(Boolean)
    const file = projectRouteFile(request, project, target)
    if (isErr(file)) return Promise.reject(file)
    if (projects.currentSession.peek() !== opening) {
      const settings = await prepareProjectSessionSettings(
        app,
        project,
        request.signal
      )
      request.signal.throwIfAborted()
      if (!ownsServices() || opening.signal.aborted) return redirect(PATHS.HOME)
      const error = settings.applyToSession(opening.signal)
      if (isErr(error)) return Promise.reject(error)
      projects.openProject(project, { reuse: true })
    }
    const error =
      file &&
      (await openProjectRouteEditor(
        app,
        opening,
        file,
        request.signal,
        fileOperations
      ))
    if (isErr(error)) return Promise.reject(error)
    return opening
  }
  const path =
    source.kind === 'cloud'
      ? await source.cloud.openProject(source.id)
      : source.path
  request.signal.throwIfAborted()
  if (!ownsServices()) return redirect(PATHS.HOME)
  const library = await getProjectLibraryOwnership(
    app.settings.get().app.libraries.current,
    path
  )
  request.signal.throwIfAborted()
  if (!ownsServices()) return redirect(PATHS.HOME)
  const loadedProject = await readProject(fileOperations, path, {
    signal: request.signal,
    library,
  })
  request.signal.throwIfAborted()
  if (!ownsServices()) return redirect(PATHS.HOME)
  const project: NextProject =
    source.kind === 'cloud'
      ? {
          ...loadedProject,
          storage: { type: 'cloud', projectId: source.id },
          metadata: {
            ...loadedProject.metadata,
            title:
              source.cloud.projects.peek().find((item) => item.id === source.id)
                ?.title || loadedProject.metadata.title,
          },
        }
      : loadedProject
  const target = app.registry
    .get(navigationFacet)
    ?.map((reader) => reader.read(new URL(request.url)))
    .find(Boolean)
  const file = projectRouteFile(request, project, target)
  if (isErr(file)) return Promise.reject(file)
  const prepared = await prepareProjectSessionSettings(
    app,
    project,
    request.signal
  )
  request.signal.throwIfAborted()
  if (!ownsServices()) return redirect(PATHS.HOME)
  const session = batch(() => {
    if (source.kind === 'cloud') app.closeLegacyProject?.()
    const projectSession = projects.openProject(project, { reuse: true })
    return prepared.applyToSession(projectSession.signal) ?? projectSession
  })
  if (isErr(session)) {
    projects.suspend()
    return Promise.reject(session)
  }
  const error =
    file &&
    (await openProjectRouteEditor(
      app,
      session,
      file,
      request.signal,
      fileOperations
    ))
  if (isErr(error)) return Promise.reject(error)
  return session
}

export const fileLoader =
  ({ app }: { app: App }): LoaderFunction =>
  async (routerData) => {
    const assertCurrent = app.beginFileRouteLoad(routerData.request.signal)
    const {
      settings: { actor: settingsActor },
    } = app
    const { kclManager } = app.singletons
    const params = { ...routerData.params }
    // Old web bookmarks encode /browser/... as the file route's id. These
    // paths no longer identify projects, so return home before filesystem I/O.
    if (params.id?.startsWith('/browser')) {
      return redirect(PATHS.HOME)
    }

    if (params.id?.startsWith('local:')) {
      const url = new URL(routerData.request.url)
      url.pathname = url.pathname.replace(
        encodeURIComponent(params.id),
        encodeURIComponent(params.id.slice(6))
      )
      return redirect(url.pathname + url.search)
    }
    // A file already belonging to the open project needs no project/settings reload.
    const current = app.project
    const target = params.id
    const requestPath = new URL(routerData.request.url).pathname
    if (
      current &&
      !kclManager.modelingState?.matches('sketchSolveMode') &&
      target?.endsWith(FILE_EXT) &&
      fsZds
        .resolve(target)
        .startsWith(`${fsZds.resolve(current.path)}${fsZds.sep}`) &&
      !requestPath.includes('/onboarding') &&
      !requestPath.endsWith('/settings') &&
      (await app.fileOperations.exists(target))
    ) {
      assertCurrent()
      await current.openEditor(
        target,
        kclManager,
        undefined,
        true,
        assertCurrent,
        { deferModeling: true }
      )
      assertCurrent()
      return
    }
    const waitForCloudAuth = async () => {
      const auth = app.registry.optional(authService)
      if (auth)
        await waitFor(auth.actor, (state) => !state.matches('checkIfLoggedIn'))
      assertCurrent()
    }
    if (
      params.id?.startsWith('cloud:') ||
      (params.id && !params.id.includes('/') && !params.id.includes('\\'))
    ) {
      await waitForCloudAuth()
      const cloud = app.registry.required(cloudStorageService)
      const location = await resolveProjectLocation(params.id, cloud.exists)
      assertCurrent()
      if (location.type === 'cloud') {
        const path = fsZds.join(cloud.root, location.id)
        return redirect(
          `${PATHS.FILE}/${encodeURIComponent(path)}${new URL(routerData.request.url).search}`
        )
      }
      params.id = location.id
      assertCurrent()
    }

    const cloudStorage = app.registry.required(cloudStorageService)
    if (params.id?.startsWith(`${cloudStorage.root}${fsZds.sep}`)) {
      await waitForCloudAuth()
      const id = cloudStorage.idFor(params.id)
      if (current?.path !== fsZds.join(cloudStorage.root, id)) {
        await cloudStorage.refreshProject(
          id,
          () => !routerData.request.signal.aborted
        )
      } else {
        await cloudStorage.openProject(id)
      }
      assertCurrent()
    }

    const wasmInstance = await kclManager.wasmInstancePromise
    assertCurrent()

    // Resolve the project root before loading project settings. Loading project
    // settings from a selected file's parent folder creates project.toml in
    // nested folders and makes them look like project roots.
    const appSettings = await loadRouteSettings(app, wasmInstance)
    assertCurrent()
    const currentProjectPath = app.project?.projectIORefSignal.value.path
    const targetLibraryPath = params.id
      ? (
          await getProjectLibraryOwnership(
            appSettings.settings.app.libraries?.current ?? [],
            params.id
          )
        )?.libraryPath
      : undefined
    const projectPathData = params.id
      ? parseProjectRoute(appSettings.configuration, params.id, {
          activeProjectPath: currentProjectPath,
          candidateProjectDirectories: targetLibraryPath
            ? [targetLibraryPath]
            : [],
        })
      : undefined

    if (!projectPathData) {
      return Promise.reject(
        new Error('bug: projectPathData undefined, early return')
      )
    }

    await loadRouteSettings(app, wasmInstance, projectPathData.projectPath)
    assertCurrent()

    const { projectName, projectPath, currentFileName, currentFilePath } =
      projectPathData
    const storage = app.projectSession.storageFor(projectPath)
    const projectInfoOptions = {
      createMissingEntrypoint: storage.createMissingEntrypoint,
      readOnly: !storage.writeAvailability.peek().writable,
    }

    const urlObj = new URL(routerData.request.url)

    if (!urlObj.pathname.endsWith('/settings')) {
      const fallbackFile = (
        await getProjectInfo(
          app.registry.required(fileOperationsService),
          projectPath,
          wasmInstance,
          projectInfoOptions
        )
      ).default_file
      let fileExists = true
      if (currentFilePath && fileExists) {
        try {
          await app.registry
            .required(fileOperationsService)
            .stat(currentFilePath)
        } catch (e) {
          if (isPathNotFoundError(e)) {
            fileExists = false
          }
        }
      }

      // If we are navigating to the project and want to navigate to its
      // default file, redirect to it keeping everything else in the URL the same.
      if (projectPath && !currentFileName && fileExists && params.id) {
        const encodedId = safeEncodeForRouterPaths(params.id)
        const requestUrlWithDefaultFile = routerData.request.url.replace(
          encodedId,
          safeEncodeForRouterPaths(fallbackFile)
        )
        return redirect(requestUrlWithDefaultFile)
      }

      if (!fileExists || !currentFileName || !currentFilePath || !projectName) {
        const routerSearch = getRouterSearchFromRequestUrl(
          routerData.request.url,
          Boolean(window.electron)
        )
        const onboardingChildRoute = params.id
          ? getOnboardingChildRoute(routerData.request.url, params.id)
          : ''
        return redirect(
          `${PATHS.FILE}/${encodeURIComponent(
            fallbackFile
          )}${onboardingChildRoute}${routerSearch}`
        )
      }
    }

    // Set the file system manager to the project path
    // So that WASM gets an updated path for operations
    projectFsManager.setOperations(app.fileOperations)
    projectFsManager.dir = projectPath

    const defaultProjectData = {
      name: projectName || 'unnamed',
      path: projectPath,
      children: [],
      kcl_file_count: 0,
      directory_count: 0,
      metadata: null,
      default_file: projectPath,
      readWriteAccess: true,
    }

    const maybeProjectInfo = await getProjectInfo(
      app.registry.required(fileOperationsService),
      projectPath,
      wasmInstance,
      projectInfoOptions
    )
    assertCurrent()

    const project = maybeProjectInfo ?? defaultProjectData
    const cloud = app.registry.required(cloudStorageService)
    if (projectPath.startsWith(`${cloud.root}${fsZds.sep}`))
      project.cloudProjectId = cloud.idFor(projectPath)

    // Fire off the event to load the project settings
    // once we know it's idle.
    await waitFor(settingsActor, (state) => state.matches('idle'))
    assertCurrent()
    settingsActor.send({
      type: 'load.project',
      project,
    })
    await waitFor(settingsActor, (state) => state.matches('idle'))
    assertCurrent()

    // Test seeds must reach storage too: sketch insertion reads the saved file.
    const providedCode =
      window.electron?.process.env.NODE_ENV === 'test'
        ? kclManager.localStoragePersistCode()
        : undefined
    if (providedCode !== undefined) {
      await app.fileOperations.writeFile(
        currentFilePath || PROJECT_ENTRYPOINT,
        providedCode
      )
      assertCurrent()
    }
    const projectRef = await app.openProject(project, assertCurrent)
    await projectRef.openEditor(
      currentFilePath || PROJECT_ENTRYPOINT,
      app.singletons.kclManager,
      undefined,
      true,
      assertCurrent
    )
    assertCurrent()

    void app.projectLibraries.refreshProjects().catch(reportRejection)
  }

// Loads the settings and by extension the projects in the default directory
// and returns them to the Home route, along with any errors that occurred

export const homeLoader =
  ({ app }: { app: App }): LoaderFunction =>
  async (): Promise<HomeLoaderData | Response> => {
    return loadHomeProjects(app, () => {
      const tabs = app.registry?.optional(workspaceTabsService)
      if (!tabs) return app.closeProject()
      app.registry.optional(projectSessionService)?.suspend()
      app.closeLegacyProject()
      tabs.visitHome(PATHS.HOME)
    })
  }
