/** Temporary host for the navigation model. React Router still runs loaders,
 * follows redirects and owns browser history until the runtime cutover. */
import {
  createBrowserRouter,
  createHashRouter,
  createMemoryRouter,
  replace,
  type RouteObject,
} from 'react-router-dom'
import { signal, type ReadonlySignal } from '@preact/signals-core'
import type { Presentation, Screen } from '@src/lib/navigation/navigation'
import {
  entryFor,
  pathOf,
  type Destination,
  type Entry,
  type Navigate,
} from '@src/lib/navigation/entry'
import { activeDialog, dialogs, readBookmark } from '@src/lib/routePaths'
import { readLaunch } from '@src/lib/navigation/launch'
import type { LaunchInstructions } from '@src/lib/navigation/registry/launch'
import type { Persistence } from '@src/lib/navigation/registry/persistence'
import type { RouterRegistryService } from '@src/lib/navigation/registry/contract'
import type { ScopeAddresses } from '@src/lib/workspaces/registry/scopeAddresses'
import { visitFor, publicPath } from '@src/lib/navigation/visit'
import { entryAddress, type Address } from '@src/lib/navigation/desktop'
import { reportRejection } from '@src/lib/trap'

function resource(url: URL) {
  const params = new URLSearchParams(url.search)
  for (const key of Object.values(dialogs)) params.delete(key)
  params.sort()
  return url.pathname + '?' + params.toString()
}

export function createReactRouterNavigation(
  screens: Screen[],
  desktop: boolean,
  persistence: ReadonlySignal<Persistence>,
  addresses: ScopeAddresses,
  launches: ReadonlySignal<LaunchInstructions>,
  entries?: Entry[],
  win?: Window
) {
  // React Router strips fragments from loader requests. Keep the original
  // Settings target when a bookmark redirects to its canonical address.
  let loadingLocation: () => Address | undefined = () =>
    entries?.at(-1) ?? (win && entryAddress(win.location, desktop))
  const routes: RouteObject[] = screens.map(({ path, loader }, index) => ({
    id: String(index),
    path,
    loader: loader
      ? ({ request, params }) => {
          const hash = loadingLocation()?.hash
          const url = new URL(request.url)
          const bookmark = readBookmark({
            pathname: url.pathname,
            search: url.search,
            hash: hash ?? '',
          })
          if (bookmark.pathname !== url.pathname)
            return replace(pathOf(bookmark))
          if (hash)
            request = new Request(request.url + hash, {
              signal: request.signal,
            })
          return loader({ request, params })
        }
      : undefined,
    shouldRevalidate: ({ currentUrl, nextUrl, defaultShouldRevalidate }) =>
      currentUrl.href !== nextUrl.href &&
      (activeDialog(currentUrl.search) || activeDialog(nextUrl.search)) &&
      resource(currentUrl) === resource(nextUrl)
        ? false
        : defaultShouldRevalidate,
  }))
  const router = entries
    ? createMemoryRouter(routes, { initialEntries: entries.map(readBookmark) })
    : (desktop ? createHashRouter : createBrowserRouter)(routes, {
        window: win,
      })
  loadingLocation = () =>
    router.state.navigation.location ?? router.state.location
  const presentation = signal<Presentation>()
  let revision = 0
  function commit() {
    const { initialized, navigation, location, matches, errors } = router.state
    if (navigation.state !== 'idle') presentation.peek()?.launch?.invalidate()
    if (!initialized || navigation.state !== 'idle') return
    const entry: Entry = location
    const bookmark = readBookmark(entry)
    // React Router handles registered screens. Resolve additional address
    // formats that reach the fallback before presenting the missing page.
    const screen = screens[Number(matches.at(-1)?.route.id)]
    const path =
      screen?.path === '*' && bookmark.pathname !== '/'
        ? addresses.peek().select(bookmark.pathname).pathname
        : bookmark.pathname
    if (bookmark !== entry || path !== entry.pathname) {
      void router
        .navigate(pathOf({ ...bookmark, pathname: path }), {
          replace: true,
          state: entry.state,
        })
        .catch(reportRejection)
      return
    }
    const dialog = activeDialog(entry.search)
    presentation.value = {
      entry,
      view: screen?.element,
      dialog: dialog ? screen?.dialogs?.[dialog] : undefined,
      failure: errors ? { error: Object.values(errors)[0] } : undefined,
      launch: readLaunch(
        entry.search,
        desktop,
        launches.peek(),
        persistence.peek()
      ),
    }
  }
  let committing = false
  const unsubscribe = router.subscribe(() => {
    committing = true
    try {
      commit()
    } finally {
      committing = false
    }
  })
  commit()
  const navigate: Navigate = async (to, options) => {
    const current = ++revision
    // Resolving the selected file can request a replacement from inside the
    // subscriber. React Router resets the history action when it returns.
    if (committing) {
      await Promise.resolve()
      if (current !== revision) return
    }
    if (typeof to === 'number') return router.navigate(to)
    const entry = readBookmark(
      entryFor(to, router.state.location, options?.state)
    )
    await router.navigate(pathOf(entry), {
      replace: options?.replace,
      state: entry.state,
    })
    // Redirects and browser traversal can resolve the same promise without
    // committing this request. A different Tab can even have the same URL.
    const { location, errors, historyAction } = router.state
    if (
      current === revision &&
      !errors &&
      historyAction !== 'POP' &&
      pathOf(location) === pathOf(entry) &&
      location.state === entry.state
    )
      options?.onCommit?.()
  }
  return {
    presentation,
    navigate,
    href: (to: Destination) =>
      (desktop ? '#' : '') +
      publicPath(
        visitFor(
          entryFor(to, router.state.location),
          persistence.value,
          addresses.value.publish,
          launches.value
        )
      ),
    get entry() {
      return router.state.location
    },
    get action() {
      return router.state.historyAction
    },
    get loading() {
      return router.state.navigation.state !== 'idle'
    },
    refresh: () => router.revalidate(),
    cancelPending: () => {
      if (router.state.navigation.state === 'idle') return
      void Promise.resolve(
        navigate(pathOf(router.state.location), {
          replace: true,
          state: router.state.location.state,
        })
      ).catch(reportRejection)
    },
    dispose: () => {
      revision++
      unsubscribe()
      router.dispose()
    },
  }
}

export function createBrowserBoundary(
  screens: Screen[],
  win: Window,
  desktop: boolean,
  persistence: ReadonlySignal<Persistence>,
  addresses: ScopeAddresses,
  launches: ReadonlySignal<LaunchInstructions>
) {
  const navigation = createReactRouterNavigation(
    screens,
    desktop,
    persistence,
    addresses,
    launches,
    undefined,
    win
  )
  return {
    navigation,
    start(service: RouterRegistryService) {
      const disconnect = service.connect(
        navigation.navigate,
        navigation.cancelPending
      )
      const stop = navigation.presentation.subscribe((screen) => {
        if (screen) service.commit(screen.entry)
      })
      return () => {
        stop()
        disconnect()
        navigation.dispose()
      }
    },
  }
}
