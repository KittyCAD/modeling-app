import type { RouterRegistryService } from '@src/registry/contracts/router'
import { useLayoutEffect } from 'react'
import { useNavigation } from '@src/lib/navigation/NavigationView'

export function RouterServiceSync({
  router,
}: {
  router: RouterRegistryService
}) {
  const { entry: location, navigate } = useNavigation()

  useLayoutEffect(() => router.setNavigate(navigate), [router, navigate])

  useLayoutEffect(() => {
    router.setLocation(location)
  }, [router, location])

  return null
}
