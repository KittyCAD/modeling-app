import { readBrowserApiSubdomain } from '@src/env'
import type { App } from '@src/lib/app'
import { authService } from '@src/lib/auth/registry/contract'
import { mountedCloudPath } from '@src/lib/cloudProjects/runtime/paths'
import fsZds from '@src/lib/fs-zds'
import { isDesktop } from '@src/lib/isDesktop'
import {
  getRouterSearchFromRequestUrl,
  PATHS,
  parseProjectRoute,
} from '@src/lib/paths'
import { getProjectLibraryOwnership } from '@src/lib/projectLibraryOwnership'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import type { ProjectSource } from '@src/lib/projectSession/address'
import { openProject } from '@src/lib/projectSession/registry/openProject'
import { loadHomeProjects } from '@src/lib/routeLoaderUtils'
import { projectRoute } from '@src/lib/routePaths'
import type { HomeLoaderData } from '@src/lib/types'
import { resolveNavigation } from '@src/lib/workspaces/navigation'
import {
  navigationFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import { generateSignInUrl } from '@src/lib/auth/navigation'
import type { LoaderFunction } from 'react-router-dom'
import { redirect } from 'react-router-dom'
import { waitFor } from 'xstate'
import { waitForUserFeaturesSettled } from '@src/machines/userFeaturesMachine'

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
    const versionId =
      new URL(request.url).searchParams.get('version') ?? undefined
    if (versionId !== undefined && !/^[a-z0-9-]+$/i.test(versionId))
      return Promise.reject(new Error('Invalid project version ID'))
    return loadProjectSession(app, request, {
      type: 'cloud',
      projectId: id,
      versionId,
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
    if (new URL(request.url).searchParams.has('version'))
      return Promise.reject(
        new Error('Local project versions are unavailable.')
      )
    return loadProjectSession(app, request, { type: 'local', path })
  }

async function loadProjectSession(
  app: App,
  request: Request,
  source: ProjectSource
) {
  const { target, problem } = resolveNavigation(
    new URL(request.url),
    app.registry.get(navigationFacet)
  )
  if (problem) return Promise.reject(new Error(problem))
  const result = await openProject(app, {
    source,
    target,
    signal: request.signal,
  })
  return result === 'superseded' ? redirect(PATHS.HOME) : result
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
    const auth = app.registry.optional(authService)
    if (auth) {
      const state = await waitFor(
        auth.actor,
        (snapshot) => !snapshot.matches('checkIfLoggedIn'),
        { signal: request.signal }
      )
      request.signal.throwIfAborted()
      if (state.matches('loggedIn')) {
        await waitForUserFeaturesSettled(
          app.userFeatures.actor,
          undefined,
          request.signal
        )
        request.signal.throwIfAborted()
      }
    }
    return loadHomeProjects(app, () => {
      const tabs = app.registry?.optional(workspaceTabsService)
      if (!tabs) return app.closeProject()
      app.registry.optional(projectSessionService)?.suspend()
      app.closeLegacyProject()
    })
  }
