import { testLaunches } from '@src/test-setup/launch'
import { createReactRouterNavigation } from '@src/lib/navigation/reactRouterAdapter'
import { signal } from '@preact/signals-core'
import type { RouterRegistryService } from '@src/lib/navigation/registry/contract'
import { useLayoutEffect, useState, type ReactNode } from 'react'
import {
  NavigationView,
  useNavigation,
} from '@src/lib/navigation/NavigationView'
import type { Screen } from '@src/lib/navigation/navigation'
import { entryFor, type Entry } from '@src/lib/navigation/entry'
import { settingsPersistence } from '@src/lib/settings/navigation'
import { testAddresses } from '@src/test-setup/scopeAddresses'

type Seed = string | Partial<Entry>
/** Run the app's loader and presentation code with an isolated history per test. */
export function testNavigation(
  screens: Screen[],
  { initialEntries = ['/'] }: { initialEntries?: Seed[] } = {}
) {
  const entries = initialEntries.map((seed) =>
    entryFor(
      seed,
      { pathname: '/', search: '', hash: '' },
      typeof seed === 'string' ? null : seed.state
    )
  )
  const navigation = createReactRouterNavigation(
    screens,
    false,
    signal([settingsPersistence]),
    testAddresses,
    signal(testLaunches),
    entries
  )
  return {
    navigation,
    navigate: navigation.navigate,
    dispose: navigation.dispose,
    get entry() {
      return navigation.entry
    },
    get action() {
      return navigation.action
    },
    refresh: navigation.refresh,
  }
}

export function TestView({
  router,
  service,
  children,
}: {
  router: ReturnType<typeof testNavigation>
  service?: RouterRegistryService
  children?: ReactNode
}) {
  useLayoutEffect(() => {
    if (!service) return
    const disconnect = service.connect(
      router.navigate,
      router.navigation.cancelPending
    )
    const stop = router.navigation.presentation.subscribe((screen) => {
      if (screen) service.commit(screen.entry)
    })
    return () => {
      stop()
      disconnect()
    }
  }, [router, service])
  return (
    <NavigationView
      navigation={router.navigation}
      layout={(view) => (
        <>
          {children}
          {view}
        </>
      )}
    />
  )
}

export function TestNavigation({
  children,
  initialEntries,
  service,
}: {
  service?: RouterRegistryService
  children: ReactNode
  initialEntries?: Seed[]
}) {
  const [router] = useState(() =>
    testNavigation([{ path: '*' }], { initialEntries })
  )
  return (
    <TestView router={router} service={service}>
      {children}
    </TestView>
  )
}

export function TestDialog() {
  return useNavigation().dialog
}
