import { AppStateProvider } from '@src/AppState'
import { Auth } from '@src/Auth'
import { OpenInDesktopAppHandler } from '@src/components/OpenInDesktopAppHandler'
import { RouteProvider } from '@src/components/RouteProvider'
import { useApp } from '@src/lib/boot'
import { ReduceMotionContext } from '@src/lib/settings/ReduceMotionContext'
import { routerService } from '@src/registry/contracts/router'
import { RouterServiceSync } from '@src/registry/extensions/router/RouterServiceSync'
import { useSelector } from '@xstate/react'
import { Outlet } from 'react-router-dom'

// Root component will live for the entire applications runtime
// This is a great place to add polling code.
function RootLayout() {
  const app = useApp()
  const router = app.registry.required(routerService)
  const reduceMotion = useSelector(app.settings.actor, (state) =>
    state.matches('loadingUser') ? null : state.context.app.reduceMotion.current
  )
  return (
    <>
      <RouterServiceSync router={router} />
      <OpenInDesktopAppHandler>
        <RouteProvider>
          <Auth>
            <AppStateProvider>
              <ReduceMotionContext.Provider value={reduceMotion}>
                <Outlet />
              </ReduceMotionContext.Provider>
            </AppStateProvider>
          </Auth>
        </RouteProvider>
      </OpenInDesktopAppHandler>
    </>
  )
}

export default RootLayout
