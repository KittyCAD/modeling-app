import { CommandBar } from '@src/components/CommandBar/CommandBar'
import { ErrorPage } from '@src/components/ErrorPage'
import { createFileRouteRevalidation } from '@src/lib/fileRouteRevalidation'
import makeUrlPathRelative from '@src/lib/makeUrlPathRelative'
import { PATHS } from '@src/lib/routePaths'
import { ProjectRoute } from '@src/lib/projectSession/next/ProjectRoute'
import { ProjectSettings } from '@src/lib/settings/ProjectSettings'
import { Telemetry } from '@src/routes/Telemetry'
import { Outlet, type RouteObject, type LoaderFunction } from 'react-router-dom'

/** Dialog navigation retains the project loader's captured opening and mounted views. */
export function createProjectShellRoutes(loaders: {
  project: LoaderFunction
  local: LoaderFunction
}): RouteObject[] {
  return [
    { id: PATHS.PROJECT, parameter: 'id', loader: loaders.project },
    { id: PATHS.LOCAL, parameter: 'path', loader: loaders.local },
  ].map(({ id, parameter, loader }) => ({
    id,
    path: `${id}/:${parameter}`,
    loader,
    shouldRevalidate: createFileRouteRevalidation(
      `${id}/:${parameter}`,
      [PATHS.SETTINGS, PATHS.TELEMETRY],
      parameter
    ),
    errorElement: <ErrorPage />,
    element: (
      <>
        <Outlet />
        <ProjectRoute />
        <CommandBar />
      </>
    ),
    children: [
      {
        path: makeUrlPathRelative(PATHS.SETTINGS),
        element: <ProjectSettings />,
      },
      { path: makeUrlPathRelative(PATHS.TELEMETRY), element: <Telemetry /> },
    ],
  }))
}
