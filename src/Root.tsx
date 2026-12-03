import { AppStateProvider } from '@src/AppState'
import { Auth } from '@src/Auth'
import { OpenInDesktopAppHandler } from '@src/components/OpenInDesktopAppHandler'
import { RouteProvider } from '@src/components/RouteProvider'
import { StepConversionSync } from '@src/components/StepConversions'
import { useApp } from '@src/lib/boot'
import { routerService } from '@src/registry/contracts/router'
import { RouterServiceSync } from '@src/registry/extensions/router/RouterServiceSync'
import { Outlet } from 'react-router-dom'

// Root component will live for the entire applications runtime
// This is a great place to add polling code.
function RootLayout() {
  const app = useApp()
  const router = app.registry.required(routerService)
  return (
    <>
      <RouterServiceSync router={router} />
      <OpenInDesktopAppHandler>
        <RouteProvider>
          <Auth>
            <AppStateProvider>
              <StepConversionSync />
              <Outlet />
            </AppStateProvider>
          </Auth>
        </RouteProvider>
      </OpenInDesktopAppHandler>
    </>
  )
}

export default RootLayout
