import { SessionExpiredDialogHost } from '@src/components/SessionExpiredDialog'
import { useAuthNavigation } from '@src/hooks/useAuthNavigation'
import { useFileSystemWatcher } from '@src/hooks/useFileSystemWatcher'
import { getAppSettingsFilePath } from '@src/lib/desktop'
import { trap } from '@src/lib/trap'
import { useEffect, useState } from 'react'

import { AppStateProvider } from '@src/AppState'
import { Auth } from '@src/Auth'
import { OpenInDesktopAppHandler } from '@src/components/OpenInDesktopAppHandler'
import { installScrollbars } from '@src/lib/scrollbars'
import { useApp } from '@src/lib/boot'
import { ReduceMotionContext } from '@src/lib/settings/ReduceMotionContext'
import { useLayoutEffect } from 'react'
import type { ReactNode } from 'react'

function RootLayout({ children }: { children: ReactNode }) {
  useEffect(installScrollbars, [])
  const app = useApp()
  const preferences = app.settings.useSettings().app
  const shininess = preferences.shininess.currentSignal.value
  useLayoutEffect(() => {
    const root = document.documentElement
    root.dataset.shininess = shininess
    return () => root.removeAttribute('data-shininess')
  }, [shininess])

  const chatColorScheme = preferences.chatColorScheme.currentSignal.value
  useLayoutEffect(() => {
    const root = document.documentElement
    root.dataset.chatColorScheme = chatColorScheme
    return () => root.removeAttribute('data-chat-color-scheme')
  }, [chatColorScheme])

  const reduceMotion = app.settings.store.ready.value
    ? preferences.reduceMotion.currentSignal.value
    : null
  useLayoutEffect(() => {
    const root = document.documentElement
    root.toggleAttribute('data-reduce-motion', reduceMotion !== false)
    return () => root.removeAttribute('data-reduce-motion')
  }, [reduceMotion])

  return (
    <>
      <OpenInDesktopAppHandler>
        <RouteEffects />
        <Auth>
          <AppStateProvider>
            <ReduceMotionContext.Provider value={reduceMotion}>
              {children}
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
  const settingsStore = app.settings.store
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
      settingsStore.reload()
    },
    settingsPath ? [settingsPath] : []
  )
  return null
}
