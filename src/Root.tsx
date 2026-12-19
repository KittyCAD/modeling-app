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
import { ReduceMotionContext } from '@src/lib/settings/ReduceMotionContext'
import { ProjectSwitchGuard } from '@src/lib/workspaces/ProjectSwitchGuard'
import { routerService } from '@src/registry/contracts/router'
import { RouterServiceSync } from '@src/registry/extensions/router/RouterServiceSync'
import { useSelector } from '@xstate/react'
import { useLayoutEffect } from 'react'
import { Outlet } from 'react-router-dom'

function RootLayout() {
  const app = useApp()
  const router = app.registry.required(routerService)
  const shininess = useSelector(
    app.settings.actor,
    (state) => state.context.app.shininess.current
  )
  useLayoutEffect(() => {
    const root = document.documentElement
    root.dataset.shininess = shininess
    return () => root.removeAttribute('data-shininess')
  }, [shininess])

  const chatColorScheme = useSelector(
    app.settings.actor,
    (state) => state.context.app.chatColorScheme.current
  )
  useLayoutEffect(() => {
    const root = document.documentElement
    root.dataset.chatColorScheme = chatColorScheme
    return () => root.removeAttribute('data-chat-color-scheme')
  }, [chatColorScheme])

  const reduceMotion = useSelector(app.settings.actor, (state) =>
    state.matches('loadingUser') ? null : state.context.app.reduceMotion.current
  )
  useLayoutEffect(() => {
    const root = document.documentElement
    root.toggleAttribute('data-reduce-motion', reduceMotion !== false)
    return () => root.removeAttribute('data-reduce-motion')
  }, [reduceMotion])

  return (
    <>
      <RouterServiceSync router={router} />
      <ProjectSwitchGuard />
      <OpenInDesktopAppHandler>
        <RouteEffects />
        <Auth>
          <AppStateProvider>
            <ReduceMotionContext.Provider value={reduceMotion}>
              <Outlet />
            </ReduceMotionContext.Provider>
          </AppStateProvider>
        </Auth>
        <SessionExpiredDialogHost />
      </OpenInDesktopAppHandler>
    </>
  )
}

export default RootLayout

// TODO: Move sign-in redirects to `Auth` and the desktop settings file watcher
// to the settings service. Keep redirects behind `OpenInDesktopAppHandler` so
// they wait for the user's choice, and watch settings across project switches.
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
