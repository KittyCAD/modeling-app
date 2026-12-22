import { effect } from '@preact/signals-core'
import {
  UNSAFE_createRouter,
  UNSAFE_mapRouteProperties,
  NavigationType,
  createPath,
  type Location,
  type NavigateOptions,
  type RouteObject,
  type To,
} from 'react-router-dom'
import { entryAddress } from '@src/lib/navigation/desktop'
import {
  initialEntry,
  publicPath,
  restoreVisit,
  visitFor,
  type Visit,
} from '@src/lib/navigation/visit'
import type { ActiveWorkspace } from '@src/lib/workspaces/tabs'
import type { RouterRegistryService } from '@src/registry/contracts/router'
import { shellAddress } from '@src/lib/navigation/selection'
import { PATHS } from '@src/lib/routePaths'

type LoaderHistory = Parameters<typeof UNSAFE_createRouter>[0]['history']

/** Temporary loader and rendering adapter. Only Zoo owns the native history stack.
 * Loader requests use internal paths, while link targets use the shareable address. */
export function createBrowserBoundary(
  routes: RouteObject[],
  win: Window,
  desktop: boolean
) {
  const url = new URL(win.location.href)
  const input = entryAddress(url, desktop)
  if (desktop && !url.hash) input.pathname = '/'
  let current = initialEntry(input, win.history.state)
  let action: NavigationType = NavigationType.Pop
  let traversing = false
  const origin = desktop ? 'https://app.zoo.dev' : url.origin
  function encode(to: To) {
    const { pathname, search, hash } = new URL(
      typeof to === 'string' ? to : createPath(to),
      origin
    )
    return { pathname, search, hash }
  }
  const href = (visit: Visit) => (desktop ? '#' : '') + publicPath(visit)
  const history: LoaderHistory = {
    get action() {
      return action
    },
    get location() {
      return current
    },
    createHref: (to) =>
      href(visitFor({ ...encode(to), key: 'link', state: null })),
    createURL: (to) => new URL(createPath(encode(to)), origin),
    encodeLocation: encode,
    go: (delta) => win.history.go(delta),
    // The subscriber below receives the complete location (including its key)
    // for all three actions, after the winning loader has settled.
    push: () => {
      action = NavigationType.Push
    },
    replace: () => {
      action = NavigationType.Replace
    },
    listen(listener) {
      function traverse(event: PopStateEvent) {
        const location = restoreVisit(event.state)
        if (!location) return
        traversing = true
        current = location
        action = NavigationType.Pop
        listener({ location, action, delta: null })
      }
      win.addEventListener('popstate', traverse)
      return () => win.removeEventListener('popstate', traverse)
    },
  }
  const router = UNSAFE_createRouter({
    routes,
    history,
    window: win,
    mapRouteProperties: UNSAFE_mapRouteProperties,
  })
  function start(
    service: RouterRegistryService,
    selection: () => ActiveWorkspace | undefined
  ) {
    let committed: Location | undefined
    let visit: Visit | undefined
    function publish(next: Visit, push: boolean) {
      visit = next
      if (push) win.history.pushState(next, '', href(next))
      else win.history.replaceState(next, '', href(next))
    }
    function commit() {
      const { initialized, navigation, location, historyAction } = router.state
      if (!initialized || navigation.state !== 'idle' || committed === location)
        return
      const next = visitFor(location)
      const transient =
        shellAddress(location.pathname).dialog === PATHS.TELEMETRY
      if (traversing && historyAction === NavigationType.Pop) visit = next
      else
        publish(
          next,
          Boolean(committed) &&
            !traversing &&
            !transient &&
            historyAction === NavigationType.Push
        )
      committed = current = location
      traversing = false
      service.setLocation(location)
    }
    const unsubscribe = router.subscribe(commit)
    const stop = effect(() => {
      const active = selection()
      if (!active || !visit || traversing || active.entryKey !== visit.key)
        return
      const workspace = active.workspace.id
      if (visit.tabId !== active.tabId || visit.workspace !== workspace)
        publish({ ...visit, tabId: active.tabId, workspace }, false)
    })
    router.initialize()
    commit()
    const reset = service.setNavigate(
      (to: To | number, options?: NavigateOptions) =>
        typeof to === 'number'
          ? router.navigate(to)
          : router.navigate(to, options)
    )
    return () => {
      reset()
      stop()
      unsubscribe()
      router.dispose()
    }
  }
  return { router, start }
}
