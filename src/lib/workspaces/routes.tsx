import { ErrorPage } from '@src/components/ErrorPage'
import { createProjectRouteRevalidation } from '@src/lib/projectRouteRevalidation'
import makeUrlPathRelative from '@src/lib/makeUrlPathRelative'
import { PATHS } from '@src/lib/routePaths'
import { WorkspaceRoute } from '@src/lib/workspaces/WorkspaceRoute'
import type { WorkspaceShellInputs } from '@src/lib/workspaces/registry/shellInputs'
import { ProjectSettings } from '@src/lib/settings/ProjectSettings'
import { Telemetry } from '@src/routes/Telemetry'
import type { RouteObject, LoaderFunction } from 'react-router-dom'
import type { ReactNode } from 'react'
import type { createGlobalWorkspace } from '@src/lib/workspaces/globalWorkspace'

/** The same shell and error boundary must occupy the same level on every visit.
 * Dialogs render in its outlet without replacing the workspace. */
export function createWorkspaceRoutes({
  inputs,
  project,
  local,
  global,
}: {
  inputs: WorkspaceShellInputs
  project: LoaderFunction
  local: LoaderFunction
  global?: {
    controller: ReturnType<typeof createGlobalWorkspace>
    loader: LoaderFunction
    settings: ReactNode
    effects?: ReactNode
  }
}): RouteObject[] {
  const routes: (Pick<
    RouteObject,
    'id' | 'path' | 'loader' | 'shouldRevalidate'
  > & {
    unbound?: typeof global
  })[] = [
    { id: PATHS.PROJECT, parameter: 'id', loader: project },
    { id: PATHS.LOCAL, parameter: 'path', loader: local },
  ].map(({ id, parameter, loader }) => ({
    id,
    path: `${id}/:${parameter}`,
    loader,
    shouldRevalidate: createProjectRouteRevalidation(
      `${id}/:${parameter}`,
      [PATHS.SETTINGS, PATHS.TELEMETRY],
      parameter
    ),
  }))
  if (global) {
    routes.push(
      {
        id: PATHS.HOME,
        path: PATHS.HOME,
        loader: global.loader,
        unbound: global,
      },
      {
        id: PATHS.LIBRARY,
        path: PATHS.LIBRARY + '/:libraryId',
        loader: global.loader,
        unbound: global,
      }
    )
  }
  return routes.map(({ unbound, ...route }) => {
    return {
      ...route,
      errorElement: <ErrorPage />,
      element: (
        <WorkspaceRoute inputs={inputs} global={unbound?.controller}>
          {unbound?.effects}
        </WorkspaceRoute>
      ),
      children: [
        {
          path: makeUrlPathRelative(PATHS.SETTINGS),
          element: unbound ? (
            unbound.settings
          ) : (
            <ProjectSettings currentSession={inputs.session} />
          ),
        },
        { path: makeUrlPathRelative(PATHS.TELEMETRY), element: <Telemetry /> },
      ],
    }
  })
}
