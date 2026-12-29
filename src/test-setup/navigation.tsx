import { reportRejection } from '@src/lib/trap'
import { testLaunches } from '@src/test-setup/launch'
import { readLaunch } from '@src/lib/navigation/launch'
import type { RouterRegistryService } from '@src/lib/navigation/registry/contract'
import { useLayoutEffect, useState, type ReactNode } from 'react'
import {
  NavigationView,
  useNavigation,
} from '@src/lib/navigation/NavigationView'
import {
  createNavigation,
  type Screen,
  type Change,
} from '@src/lib/navigation/navigation'
import { entryFor, type Entry } from '@src/lib/navigation/entry'
import { settingsPersistence } from '@src/lib/settings/navigation'
import {
  testScopeAddresses,
  type TestProjectLoader,
} from '@src/test-setup/scopeAddresses'
import { visitFor, publicPath } from '@src/lib/navigation/visit'

type Seed = string | Partial<Entry>
/** Run the app's loader and presentation code with an isolated history per test. */
export function testNavigation(
  screens: Screen[],
  {
    initialEntries = ['/'],
    loadProject,
  }: {
    initialEntries?: Seed[]
    loadProject?: TestProjectLoader
  } = {}
) {
  const testAddresses = testScopeAddresses(loadProject)
  const entries = initialEntries.map((seed) =>
    entryFor(
      seed,
      { pathname: '/', search: '', hash: '' },
      typeof seed === 'string' ? null : seed.state
    )
  )
  let index = entries.length - 1
  let action: Change = 'POP'
  const navigation = createNavigation(screens, entries[index], {
    launch: (entry) =>
      readLaunch(entry.search, false, testLaunches, [settingsPersistence]),
    addresses: screens.some((s) => s.scope) ? testAddresses : undefined,
    origin: 'https://app.zoo.dev',
    go(delta) {
      if (!entries[index + delta]) return
      index += delta
      return navigation.select(entries[index], 'POP')
    },
    restore(displayed) {
      const previous = entries.findIndex((entry) => entry.key === displayed.key)
      if (previous >= 0) index = previous
    },
    publish(entry, change) {
      action = change
      if (change === 'PUSH') entries.splice(++index, Infinity, entry)
      else entries[index] = entry
    },
    externalLink: (href) => ({ href, depart: () => href }),
    external: () => {},
    href: (entry) =>
      publicPath(
        visitFor(
          entry,
          [settingsPersistence],
          testAddresses.value.publish,
          testLaunches
        )
      ),
  })
  void navigation.start().catch(reportRejection)
  return {
    navigation,
    navigate: navigation.navigate,
    dispose: () => navigation.dispose(),
    get entry() {
      return entries[index]
    },
    get action() {
      return action
    },
    refresh: () => navigation.select(entries[index], 'REPLACE'),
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
