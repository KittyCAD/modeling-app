import type { RouterRegistryService } from '@src/registry/contracts/router'
import { useLayoutEffect } from 'react'
import type { BlockerFunction } from 'react-router-dom'
// eslint-disable-next-line zds/no-react-router-hooks -- Router adapter owns the location and blocker.
import { useBlocker, useLocation, useNavigate } from 'react-router-dom'

export function useNavigationBlocker(check: BlockerFunction) {
  return { blocker: useBlocker(check), location: useLocation() }
}

export function RouterServiceSync({
  router,
}: {
  router: RouterRegistryService
}) {
  const location = useLocation()
  const navigate = useNavigate()

  useLayoutEffect(() => router.setNavigate(navigate), [router, navigate])

  useLayoutEffect(() => {
    router.setLocation(location)
  }, [router, location])

  return null
}
