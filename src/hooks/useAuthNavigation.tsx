import { useEffect } from 'react'
import { readBrowserApiSubdomain } from '@src/env'
import { useApp } from '@src/lib/boot'
import { isDesktop } from '@src/lib/isDesktop'
import { isMobile } from '@src/lib/isMobile'
import { useAuthEntry } from '@src/lib/navigation/routeInputs'

export function useAuthNavigation() {
  const { auth } = useApp()
  const authState = auth.useAuthState()
  const entry = useAuthEntry()
  useEffect(() => {
    if (authState.matches('loggedIn') && entry.signingIn) {
      void entry.finish()
      return
    }
    if (!authState.matches('loggedOut')) return
    const external = !isDesktop() && !readBrowserApiSubdomain()
    if (
      external &&
      (entry.signingIn ? !isMobile() || entry.allowMobile : entry.immediate)
    ) {
      window.location.href = entry.signInUrl
    } else if (!entry.signingIn) {
      void entry.signIn()
    }
  }, [authState, entry])
}
