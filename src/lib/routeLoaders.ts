import { webSafeJoin } from '@src/lib/pathUtils'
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
  getRelativePathIfContained,
} from '@src/lib/paths'
import { getProjectLibraryOwnership } from '@src/lib/projectLibraryOwnership'
import { loadHomeProjects } from '@src/lib/routeLoaderUtils'
import type { HomeLoaderData } from '@src/lib/types'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import type { LoaderFunction } from 'react-router-dom'
import { redirect } from 'react-router-dom'
import { waitFor } from 'xstate'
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
    return loadProjectSession(app, request, { kind: 'cloud', id, cloud })
  }

/** Open a local directory through the same preparation and session lifetime as a cloud project. */
export const localLoader =
  ({ app }: { app: App }): LoaderFunction =>
  async ({ request, params }) => {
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
            readWriteAccess:
              loadedProject.metadata.readWriteAccess &&
              !source.cloud.isReadOnlyProject(source.id),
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
    fileOperations,
    new URL(request.url).searchParams.get('file')
  )
  if (isErr(error)) return Promise.reject(error)
  return session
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
      child === 'settings' ||
      child === 'telemetry' ||
      (child && /^onboarding\/desktop(?:\/[a-z-]+)?$/.test(child))
        ? '/' + child
        : ''
    const mount = fsZds.resolve('/__zoo_cloud__')
    const mounted = getRelativePathIfContained(mount, target)
    let route: string
    if (mounted !== undefined || !/^(?:[a-z]:)?[\\/]/i.test(target)) {
      const [id, ...file] =
        mounted !== undefined
          ? mounted.split(fsZds.sep)
          : [target.replace(/^cloud:/, '')]
      if (
        !id ||
        id === '.' ||
        id === '..' ||
        /[\\/:]/.test(id) ||
        params.id?.startsWith('local:')
      )
        return redirect(PATHS.HOME)
      route = PATHS.PROJECT + '/' + encodeURIComponent(id)
      if (file.length) query.set('file', webSafeJoin(file))
    } else {
      const library = await getProjectLibraryOwnership(
        app.settings.get().app.libraries.current,
        target
      )
      const { projectPath, currentFilePath } = parseProjectRoute({}, target, {
        candidateProjectDirectories: library ? [library.libraryPath] : [],
      })
      route = PATHS.LOCAL + '/' + encodeURIComponent(projectPath)
      if (currentFilePath)
        query.set('file', fsZds.relative(projectPath, currentFilePath))
    }
    const search = query.toString()
    return redirect(route + dialog + (search ? '?' + search : ''))
  }

export const homeLoader =
  ({ app }: { app: App }): LoaderFunction =>
  async (): Promise<HomeLoaderData | Response> => {
    return loadHomeProjects(app)
  }
