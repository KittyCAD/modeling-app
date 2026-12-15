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
  getRelativePathIfContained,
  getRouterSearchFromRequestUrl,
  PATHS,
  parseProjectRoute,
} from '@src/lib/paths'
import { CLOUD_PROJECT_LIBRARY_TYPE } from '@src/lib/projectLibraries'
import {
  getProjectLibraryOwnership,
  type ProjectLibraryOwnership,
} from '@src/lib/projectLibraryOwnership'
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
import { openInitialProjectEditor } from '@src/lib/projectSession/next/initialEditor'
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
  project?: { root: string; readOnly: boolean }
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
      projectPath: project?.root,
      projectReadOnly: project?.readOnly ?? false,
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
  const prepared = await prepareProjectSessionSettings(
    app,
    project,
    request.signal
  )
  request.signal.throwIfAborted()
  if (!ownsServices()) return redirect(PATHS.HOME)
  const session = batch(() => {
    if (source.kind === 'cloud') app.closeProject()
    const projectSession = projects.openProject(project)
    return prepared.applyToSession(projectSession.signal) ?? projectSession
  })
  if (isErr(session)) {
    projects.closeProject()
    return Promise.reject(session)
  }
  const error = await openInitialProjectEditor(
    app,
    session,
    request.signal,
    fileOperations
  )
  if (isErr(error)) return Promise.reject(error)
  return session
}

type ResolvedProjectLocation =
  | {
      kind: 'local'
      root: string
      /** Standalone projects have no owning library. */
      library: ProjectLibraryOwnership | undefined
    }
  | {
      kind: 'cloud'
      root: string
      projectId: string
      library: ProjectLibraryOwnership
    }

/** Resolve the root before loading project settings, which can create project.toml. */
async function resolveFileRouteProject(
  app: App,
  path: string,
  cloud: CloudStorageService,
  wasmInstance: Awaited<App['wasmPromise']>
): Promise<ResolvedProjectLocation> {
  // The mount owns nested files even when settings list only local libraries.
  if (path.startsWith(`${cloud.root}${fsZds.sep}`)) {
    const projectId = cloud.idFor(path)
    return {
      kind: 'cloud',
      root: cloud.pathFor(projectId),
      projectId,
      library: {
        libraryPath: cloud.root,
        libraryType: CLOUD_PROJECT_LIBRARY_TYPE,
      },
    }
  }

  const { settings, configuration } = await loadRouteSettings(app, wasmInstance)
  const libraries = settings.app.libraries?.current ?? []
  // A library nested inside the active project does not own that project.
  const activeRoot = app.project?.path
  if (
    activeRoot &&
    getRelativePathIfContained(activeRoot, path) !== undefined
  ) {
    return {
      kind: 'local',
      root: activeRoot,
      library: await getProjectLibraryOwnership(libraries, activeRoot),
    }
  }

  const library = await getProjectLibraryOwnership(libraries, path)
  const { projectPath: root } = parseProjectRoute(configuration, path, {
    candidateProjectDirectories: library ? [library.libraryPath] : [],
  })
  return { kind: 'local', root, library }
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
        const path = cloud.pathFor(location.id)
        return redirect(
          `${PATHS.FILE}/${encodeURIComponent(path)}${new URL(routerData.request.url).search}`
        )
      }
      params.id = location.id
      assertCurrent()
    }

    const id = params.id
    if (!id) return Promise.reject(new Error('No file route path provided'))
    const wasmInstance = await kclManager.wasmInstancePromise
    assertCurrent()

    const cloud = app.registry.required(cloudStorageService)
    const location = await resolveFileRouteProject(app, id, cloud, wasmInstance)
    assertCurrent()
    const relativePath = getRelativePathIfContained(location.root, id)
    if (relativePath === undefined) {
      return Promise.reject(new Error('Path is outside its project.'))
    }
    const currentFilePath = relativePath ? id : null
    if (location.kind === 'cloud') {
      await waitForCloudAuth()
      if (current?.path !== location.root) {
        await cloud.refreshProject(
          location.projectId,
          () => !routerData.request.signal.aborted
        )
      } else {
        await cloud.openProject(location.projectId)
      }
      assertCurrent()
    }

    const fileOperations = app.registry.required(fileOperationsService)
    const storage = app.projectSession.storageFor(location.root)
    const projectInfoOptions = {
      createMissingEntrypoint: storage.createMissingEntrypoint,
      readOnly: !storage.writeAvailability.peek().writable,
    }

    const urlObj = new URL(routerData.request.url)

    const isFile = async (path: string) => {
      try {
        return (await fileOperations.stat(path)).kind === 'file'
      } catch (error) {
        if (isPathNotFoundError(error)) return false
        return Promise.reject(error)
      }
    }
    if (
      !urlObj.pathname.endsWith('/settings') &&
      (!currentFilePath || !(await isFile(currentFilePath)))
    ) {
      assertCurrent()
      const fallbackFile = (
        await getProjectInfo(
          fileOperations,
          location.root,
          wasmInstance,
          projectInfoOptions
        )
      ).default_file
      // Cloud discovery does not create missing files. Stop rather than
      // redirecting to a fallback that would fail the same check again.
      if (!fallbackFile || !(await isFile(fallbackFile))) {
        assertCurrent()
        return Promise.reject(new Error('No usable project entrypoint found.'))
      }
      assertCurrent()

      // If discovery created the requested local main.kcl, continue in this
      // loader instead of redirecting back to the same file.
      if (fsZds.resolve(fallbackFile) !== fsZds.resolve(id)) {
        // Replace the route segment, not the encoded ID: percent escapes in
        // a bookmark can have different casing. Keep the child route intact.
        if (!currentFilePath) {
          urlObj.pathname = urlObj.pathname.replace(
            /^\/file\/[^/]+/i,
            getFileRoute(fallbackFile)
          )
          return redirect(urlObj.toString())
        }

        const routerSearch = getRouterSearchFromRequestUrl(
          routerData.request.url,
          Boolean(window.electron)
        )
        const onboardingChildRoute = getOnboardingChildRoute(
          routerData.request.url,
          id
        )
        return redirect(
          `${getFileRoute(fallbackFile)}${onboardingChildRoute}${routerSearch}`
        )
      }
    }

    assertCurrent()
    await loadRouteSettings(app, wasmInstance, {
      root: location.root,
      readOnly: !storage.writeAvailability.peek().writable,
    })
    assertCurrent()

    // Set the file system manager to the project path
    // So that WASM gets an updated path for operations
    projectFsManager.setOperations(app.fileOperations)
    projectFsManager.dir = location.root

    const projectInfo = await getProjectInfo(
      fileOperations,
      location.root,
      wasmInstance,
      projectInfoOptions
    )
    assertCurrent()

    const project = { ...projectInfo, ...location.library }
    if (location.kind === 'cloud') project.cloudProjectId = location.projectId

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

    const editorPath =
      currentFilePath ||
      project.default_file ||
      fsZds.join(location.root, PROJECT_ENTRYPOINT)
    // Test seeds must reach storage too: sketch insertion reads the saved file.
    const providedCode =
      window.electron?.process.env.NODE_ENV === 'test'
        ? kclManager.localStoragePersistCode()
        : undefined
    if (providedCode !== undefined) {
      await app.fileOperations.writeFile(editorPath, providedCode)
      assertCurrent()
    }
    const projectRef = await app.openProject(project, assertCurrent)
    await projectRef.openEditor(
      editorPath,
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
    return loadHomeProjects(app)
  }
