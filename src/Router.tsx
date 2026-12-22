import { workspaceShellInputs } from '@src/lib/workspaces/registry/shellInputs'
import { useSignals } from '@preact/signals-react/runtime'
import RootLayout from '@src/Root'
import { ActionButton } from '@src/components/ActionButton'
import { ErrorPage } from '@src/components/ErrorPage'
import { MachineApiController } from '@src/components/MachineApiController'
import { NetworkStatusProvider } from '@src/hooks/useNetworkContext'
import { useApp } from '@src/lib/boot'
import { isDesktop } from '@src/lib/isDesktop'
import { TestLayout } from '@src/lib/layout/TestLayout'
import { PATHS } from '@src/lib/paths'
import {
  baseLoader,
  redirectFileBookmark,
  homeLoader,
  projectLoader,
  localLoader,
} from '@src/lib/routeLoaders'
import { globalWorkspaceFor } from '@src/lib/workspaces/registry/globalWorkspace'
import { GlobalWorkspaceEffects } from '@src/lib/workspaces/GlobalWorkspaceEffects'
import { Settings } from '@src/routes/Settings'
import { createWorkspaceRoutes } from '@src/lib/workspaces/routes'
import SignIn from '@src/routes/SignIn'
import { IS_STAGING_OR_DEBUG } from '@src/routes/utils'
import { createBrowserBoundary } from '@src/lib/navigation/boundary'
import { browserNavigationService } from '@src/lib/navigation/registry'
import { useMemo, useLayoutEffect } from 'react'
import { RouterProvider } from 'react-router-dom'

/**
 * All routes in the app, used in src/lib/index.tsx
 * @returns RouterProvider
 */
export const Router = () => {
  useSignals()
  const app = useApp()
  const boundary = useMemo(
    () =>
      createBrowserBoundary(
        [
          {
            id: PATHS.INDEX,
            element: <RootLayout />,
            // Gotcha: declaring errorElement on the root will unmount the element causing our forever React components to unmount.
            // Leave errorElement on the child components, this allows for the entire react context on error pages as well.
            children: [
              {
                path: PATHS.INDEX,
                errorElement: <ErrorPage />,
                loader: baseLoader({ app }),
              },
              ...createWorkspaceRoutes({
                inputs: workspaceShellInputs(app.registry),
                global: {
                  controller: globalWorkspaceFor(app.registry),
                  loader: homeLoader({ app }),
                  settings: <Settings />,
                  effects: <GlobalWorkspaceEffects />,
                },
                project: projectLoader({ app }),
                local: localLoader({ app }),
              }),
              {
                path: '/file/:id/*',
                loader: redirectFileBookmark({ app }),
                errorElement: <ErrorPage />,
              },
              {
                path: PATHS.SIGN_IN,
                errorElement: <ErrorPage />,
                element: <SignIn />,
              },
              ...(IS_STAGING_OR_DEBUG
                ? [
                    {
                      path: '/error-page-test',
                      errorElement: <ErrorPage />,
                      loader: () => {
                        // eslint-disable-next-line suggest-no-throw/suggest-no-throw
                        throw new Error('Manual ErrorPage test')
                      },
                      element: <></>,
                    },
                    {
                      path: '/layout',
                      errorElement: <ErrorPage />,
                      element: <TestLayout />,
                    },
                  ]
                : []),
              {
                path: '*',
                element: (
                  <main className="flex h-screen flex-col items-center justify-center gap-4">
                    <h1 className="text-4xl font-bold">Page not found</h1>
                    <ActionButton Element="link" to={PATHS.HOME}>
                      Go Home
                    </ActionButton>
                  </main>
                ),
              },
            ],
          },
        ],
        window,
        isDesktop()
      ),
    [app]
  )
  useLayoutEffect(
    () => app.registry.required(browserNavigationService).mount(boundary),
    [app, boundary]
  )
  return (
    <NetworkStatusProvider engineCommandManager={app.engineCommandManager}>
      <MachineApiController />
      <RouterProvider router={boundary.router} />
    </NetworkStatusProvider>
  )
}
