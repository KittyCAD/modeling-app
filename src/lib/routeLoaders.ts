import { cloudProjectId } from '@src/lib/projectSession/next/types'
import type {
  LocalProjectAddress,
  CloudProjectAddress,
} from '@src/lib/projectSession/address'
import { mountedCloudPath } from '@src/lib/cloudProjects/runtime/paths'
import {
  ASK_TO_OPEN_QUERY_PARAM,
  PROJECT_ID_QUERY_PARAM,
  PUBLISHED_VERSION,
} from '@src/lib/constants'
import { projectRoute } from '@src/lib/routePaths'
import { resolveNavigation } from '@src/lib/workspaces/navigation'
import { batch } from '@preact/signals-core'
import { readBrowserApiSubdomain } from '@src/env'
import { projectSettingsService } from '@src/lib/settings/registry/contract'
import type { Project as NextProject } from '@src/lib/projectSession/next/types'
import fsZds from '@src/lib/fs-zds'
import { authService } from '@src/lib/auth/registry/contract'
import {
  cloudStorageService,
  type CloudStorageService,
} from '@src/lib/cloudProjects/registry/contract'

import type { App } from '@src/lib/app'
import {
  getRouterSearchFromRequestUrl,
  PATHS,
  parseProjectRoute,
} from '@src/lib/paths'
import { getProjectLibraryOwnership } from '@src/lib/projectLibraryOwnership'
import { loadHomeProjects } from '@src/lib/routeLoaderUtils'
import type { HomeLoaderData } from '@src/lib/types'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import type { LoaderFunction } from 'react-router-dom'
import { redirect } from 'react-router-dom'
import { waitFor } from 'xstate'
import { readProject } from '@src/lib/projectSession/next/utils'
import {
  type OpenProjectSession,
  projectSessionService,
} from '@src/lib/projectSession/next/contract'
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

function routerUrl(request: Request) {
  const url = new URL(request.url)
  if (url.hash && window.electron)
    url.search = getRouterSearchFromRequestUrl(request.url, true)
  return url
}

function legacyPublishedProject(query: URLSearchParams) {
  const projectId = query.get(PROJECT_ID_QUERY_PARAM)
  if (!projectId) return
  query.delete(PROJECT_ID_QUERY_PARAM)
  query.delete(ASK_TO_OPEN_QUERY_PARAM)
  query.set('version', PUBLISHED_VERSION)
  return redirect(
    projectRoute({ type: 'cloud', projectId }) + '?' + query.toString()
  )
}

/**
 * The base loader reroutes `/` to the home route.
 */
export const baseLoader =
  (_: { app: App }): LoaderFunction =>
  async ({ request }) => {
    const url = routerUrl(request)
    const published = legacyPublishedProject(url.searchParams)
    if (published) return published

    // Let another part of the system handle the "open with web/desktop"...
    if (!window.electron && url.searchParams.has(ASK_TO_OPEN_QUERY_PARAM)) {
      return
    }

    return redirect(PATHS.HOME + url.search)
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
      if (!isDesktop() && state.matches('loggedOut')) {
        if (readBrowserApiSubdomain()) {
          const search = new URLSearchParams({ callbackUrl: request.url })
          return redirect(`${PATHS.SIGN_IN}?${search}`)
        }
        return redirect(generateSignInUrl(request.url))
      }
    }
    const cloud = app.registry.required(cloudStorageService)
    return loadProjectSession(app, request, {
      type: 'cloud',
      projectId: id,
      cloud,
    })
  }

/** Open a local directory through the same preparation and session lifetime as a cloud project. */
export const localLoader =
  ({ app }: { app: App }): LoaderFunction =>
  async ({ request, params }) => {
    const { path } = params
    if (!path)
      return Promise.reject(new Error('No local directory path provided'))
    // A link to a revision must never fall through to the writable working tree.
    if (routerUrl(request).searchParams.has('version'))
      return Promise.reject(
        new Error('Local project versions are unavailable.')
      )
    return loadProjectSession(app, request, { type: 'local', path })
  }

/** Cloud sources resolve an API ID to a mount and retain its API identity; local sources already identify a directory. */
type ProjectRouteSource =
  | LocalProjectAddress
  | (CloudProjectAddress & { cloud: CloudStorageService })

/** Prepare the project and its settings before replacing the active session or opening an editor. */
async function loadProjectSession(
  app: App,
  request: Request,
  source: ProjectRouteSource
) {
  const fileOperations = app.registry.required(fileOperationsService)
  const projects = app.registry.required(projectSessionService)
  const ownsServices = () =>
    app.registry.optional(projectSessionService) === projects &&
    (source.type === 'local' ||
      app.registry.optional(cloudStorageService) === source.cloud)
  request.signal.throwIfAborted()
  if (!ownsServices()) return redirect(PATHS.HOME)
  const url = routerUrl(request)
  const versionId =
    source.type === 'cloud'
      ? (url.searchParams.get('version') ?? undefined)
      : undefined
  if (versionId !== undefined && !/^[a-z0-9-]+$/i.test(versionId))
    return Promise.reject(new Error('Invalid project version ID'))
  const { target } = resolveNavigation(url, app.registry.get(navigationFacet))
  const retained = app.registry
    .optional(workspaceTabsService)
    ?.items.peek()
    .find((tab) => {
      if (tab.scope === 'global' || tab.opening.signal.aborted) return false
      const current = tab.opening.project.peek()
      if (source.type === 'local')
        return (
          !current.storage &&
          !current.version &&
          current.contents.path === source.path
        )
      return (
        cloudProjectId(current) === source.projectId &&
        current.version?.versionId === versionId
      )
    })
  if (retained && retained.scope !== 'global') {
    const opening = retained.opening
    const project = opening.project.peek()
    const file = projectRouteFile(target, project)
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
  if (source.type === 'cloud' && versionId) {
    const { cloud, projectId } = source
    const snapshot = await cloud.versions.open(
      projectId,
      versionId,
      request.signal,
      app.registry.optional(authService)?.user.peek()?.username
    )
    if (snapshot === 'current') {
      url.searchParams.delete('version')
      return redirect(projectRoute(source) + url.search)
    }
    let owner: OpenProjectSession | undefined
    try {
      const loaded = await readProject(fileOperations, snapshot.path, {
        signal: request.signal,
      })
      return await startSession(
        {
          ...loaded,
          version: {
            origin: { type: 'cloud', projectId },
            versionId,
            label: snapshot.label,
            signal: snapshot.signal,
            caseSensitive: snapshot.caseSensitive,
            canOpenWorkingCopy: snapshot.canOpenWorkingCopy,
          },
          metadata: {
            title: snapshot.title || loaded.metadata.title,
            defaultFile: snapshot.defaultFile || loaded.metadata.defaultFile,
            readWriteAccess: false,
          },
        },
        (session) => {
          owner = session
          session.signal.addEventListener('abort', snapshot.release, {
            once: true,
          })
        }
      )
    } catch (error) {
      if (owner && projects.currentSession.peek() === owner) projects.suspend()
      return Promise.reject(error)
    } finally {
      if (!owner) snapshot.release()
    }
  }
  const path =
    source.type === 'cloud'
      ? await source.cloud.openProject(source.projectId)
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
    source.type === 'cloud'
      ? {
          ...loadedProject,
          storage: { type: 'cloud', projectId: source.projectId },
          metadata: {
            ...loadedProject.metadata,
            readWriteAccess:
              loadedProject.metadata.readWriteAccess &&
              !source.cloud.isReadOnlyProject(source.projectId),
            title:
              source.cloud.projects
                .peek()
                .find((item) => item.id === source.projectId)?.title ||
              loadedProject.metadata.title,
          },
        }
      : loadedProject
  return startSession(project)

  async function startSession(
    project: NextProject,
    onOpen?: (session: OpenProjectSession) => void
  ) {
    request.signal.throwIfAborted()
    if (!ownsServices()) return redirect(PATHS.HOME)
    const file = projectRouteFile(target, project)
    if (isErr(file)) return Promise.reject(file)
    const prepared = await prepareProjectSessionSettings(
      app,
      project,
      request.signal
    )
    request.signal.throwIfAborted()
    if (!ownsServices()) return redirect(PATHS.HOME)
    project.version?.signal.throwIfAborted()
    const session = batch(() => {
      if (source.type === 'cloud') app.closeLegacyProject?.()
      const projectSession = projects.openProject(project, { reuse: true })
      onOpen?.(projectSession)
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
}

/** Old bookmarks identify a mounted file, a local directory or a cloud API ID.
 * Resolve only the destination. The canonical loader owns auth, settings and IO.
 */
export const redirectFileBookmark =
  ({ app }: { app: App }): LoaderFunction =>
  async ({ params, request }) => {
    const target = params.id?.replace(/^local:/, '')
    if (!target || target === '/browser' || target.startsWith('/browser/'))
      return redirect(PATHS.HOME)
    const query = new URL(request.url).searchParams
    const child = params['*']
    const dialog =
      child === 'settings' || child === 'telemetry' ? '/' + child : ''
    const mounted = mountedCloudPath(target)
    let route: string
    if (mounted !== undefined || !/^(?:[a-z]:)?[\\/]/i.test(target)) {
      const id = mounted?.projectId ?? target.replace(/^cloud:/, '')
      if (
        !id ||
        id === '.' ||
        id === '..' ||
        /[\\/:]/.test(id) ||
        params.id?.startsWith('local:')
      )
        return redirect(PATHS.HOME)
      route = projectRoute({ type: 'cloud', projectId: id })
      if (mounted?.file) query.set('file', mounted.file)
    } else {
      const library = await getProjectLibraryOwnership(
        app.settings.get().app.libraries.current,
        target
      )
      const { projectPath, currentFilePath } = parseProjectRoute({}, target, {
        candidateProjectDirectories: library ? [library.libraryPath] : [],
      })
      route = projectRoute({ type: 'local', path: projectPath })
      if (currentFilePath)
        query.set('file', fsZds.relative(projectPath, currentFilePath))
    }
    const search = query.toString()
    return redirect(route + dialog + (search ? '?' + search : ''))
  }

export const homeLoader =
  ({ app }: { app: App }): LoaderFunction =>
  async ({ request }): Promise<HomeLoaderData | Response> => {
    const published = legacyPublishedProject(routerUrl(request).searchParams)
    if (published) return published
    return loadHomeProjects(app, () => {
      const tabs = app.registry?.optional(workspaceTabsService)
      if (!tabs) return app.closeProject()
      app.registry.optional(projectSessionService)?.suspend()
      app.closeLegacyProject()
    })
  }
