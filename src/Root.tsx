import { SessionExpiredDialogHost } from '@src/components/SessionExpiredDialog'
import { useAuthNavigation } from '@src/hooks/useAuthNavigation'
import { useFileSystemWatcher } from '@src/hooks/useFileSystemWatcher'
import { getAppSettingsFilePath } from '@src/lib/desktop'
import { trap } from '@src/lib/trap'
import { useEffect, useState } from 'react'

import { AppStateProvider } from '@src/AppState'
import { Auth } from '@src/Auth'
import { OpenInDesktopAppHandler } from '@src/components/OpenInDesktopAppHandler'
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
        <RouteEffects />
        <Auth>
          <AppStateProvider>
            <Outlet />
          </AppStateProvider>
        </Auth>
        <SessionExpiredDialogHost />
      </OpenInDesktopAppHandler>
    </>
  )
}

export default RootLayout

function RouteEffects() {
  const app = useApp()
  const settingsActor = app.settings.actor
  useAuthNavigation()
  const [settingsPath, setSettingsPath] = useState<string | undefined>(
    undefined
  )
  useEffect(() => {
    getAppSettingsFilePath().then(setSettingsPath).catch(trap)
  }, [])

  useFileSystemWatcher(
    async (eventType) => {
      if (eventType !== 'change') return
      settingsActor.send({
        type: 'reload.settings',
      })
    },
    settingsPath ? [settingsPath] : []
  )
  return null
}
