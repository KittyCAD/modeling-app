import { launchFacet } from '@src/lib/navigation/registry/launch'
import {
  scopeAddresses,
  scopeAddressFacet,
} from '@src/lib/workspaces/registry/scopeAddresses'
import { tabScopeFacet } from '@src/lib/workspaces/registry/tabScopes'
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
import { PATHS } from '@src/lib/navigation/paths'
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
import { urlPersistenceFacet } from '@src/lib/navigation/registry/persistence'
import { createBrowserBoundary } from '@src/lib/navigation/boundary'
import { browserNavigationService } from '@src/lib/navigation/registry/contract'
import { useMemo, useLayoutEffect } from 'react'
import { NavigationView } from '@src/lib/navigation/NavigationView'

export const Router = () => {
  useSignals()
  const app = useApp()
  const boundary = useMemo(
    () =>
      createBrowserBoundary(
        [
          {
            path: PATHS.INDEX,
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
          },
          {
            path: PATHS.SIGN_IN,
            element: <SignIn />,
          },
          ...(IS_STAGING_OR_DEBUG
            ? [
                {
                  path: '/error-page-test',
                  loader: () => {
                    // eslint-disable-next-line suggest-no-throw/suggest-no-throw
                    throw new Error('Manual ErrorPage test')
                  },
                  element: <></>,
                },
                {
                  path: '/layout',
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
        window,
        isDesktop(),
        app.registry.observe(urlPersistenceFacet),
        scopeAddresses(
          app.registry.observe(tabScopeFacet),
          app.registry.observe(scopeAddressFacet)
        ),
        app.registry.observe(launchFacet)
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
      <NavigationView
        navigation={boundary.navigation}
        layout={(view) => <RootLayout>{view}</RootLayout>}
        renderError={(error) => <ErrorPage error={error} />}
      />
    </NetworkStatusProvider>
  )
}
