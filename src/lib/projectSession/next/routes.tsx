import { OnboardingRootRoute, onboardingRoutes } from '@src/routes/Onboarding'
import { CommandBar } from '@src/components/CommandBar/CommandBar'
import { ErrorPage } from '@src/components/ErrorPage'
import { createProjectRouteRevalidation } from '@src/lib/projectRouteRevalidation'
import makeUrlPathRelative from '@src/lib/makeUrlPathRelative'
import { PATHS } from '@src/lib/routePaths'
import { ProjectRoute } from '@src/lib/projectSession/next/ProjectRoute'
import type { ProjectShellInputs } from '@src/lib/projectSession/next/shellInputs'
import { ProjectSettings } from '@src/lib/settings/ProjectSettings'
import { Telemetry } from '@src/routes/Telemetry'
import { Outlet, type RouteObject, type LoaderFunction } from 'react-router-dom'

/** Dialog navigation retains the project loader's captured opening and mounted views. */
export function createProjectShellRoutes({
  inputs,
  project,
  local,
}: {
  inputs: ProjectShellInputs
  project: LoaderFunction
  local: LoaderFunction
}): RouteObject[] {
  return [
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
    errorElement: <ErrorPage />,
    element: (
      <>
        <Outlet />
        <ProjectRoute inputs={inputs} />
        <CommandBar />
      </>
    ),
    children: [
      {
        path: makeUrlPathRelative(PATHS.ONBOARDING),
        element: <OnboardingRootRoute />,
        children: onboardingRoutes,
      },
      {
        path: makeUrlPathRelative(PATHS.SETTINGS),
        element: <ProjectSettings currentSession={inputs.session} />,
      },
      { path: makeUrlPathRelative(PATHS.TELEMETRY), element: <Telemetry /> },
    ],
  }))
}
