import { PATHS } from '@src/lib/paths'
import type { createBrowserRouter } from 'react-router-dom'

type Router = ReturnType<typeof createBrowserRouter>

export function closeLegacyProjectOnRouteExit(
  router: Pick<Router, 'state' | 'subscribe'>,
  closeLegacyProject: () => void
) {
  const hasLegacyRoute = (state: Router['state']) =>
    state.matches.some(({ route }) => route.id === PATHS.FILE)

  let wasOnLegacyRoute = hasLegacyRoute(router.state)
  return router.subscribe((state) => {
    const isOnLegacyRoute = hasLegacyRoute(state)
    const leftLegacyRoute = wasOnLegacyRoute && !isOnLegacyRoute
    wasOnLegacyRoute = isOnLegacyRoute
    if (leftLegacyRoute) closeLegacyProject()
  })
}
