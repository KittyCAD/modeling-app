import { reportRejection } from '@src/lib/trap'
import { effect } from '@preact/signals-core'
import { entryAddress } from '@src/lib/navigation/desktop'
import {
  initialEntry,
  publicPath,
  restoreVisit,
  visitFor,
  type Visit,
} from '@src/lib/navigation/visit'
import type { ActiveWorkspace } from '@src/lib/workspaces/tabs'
import type { RouterRegistryService } from '@src/lib/navigation/registry/contract'
import { shellAddress } from '@src/lib/navigation/selection'
import { PATHS } from '@src/lib/routePaths'
import { createNavigation, type Screen } from '@src/lib/navigation/navigation'

/** Read the document once. Subsequent traversal carries a complete Zoo visit. */
export function createBrowserBoundary(
  screens: Screen[],
  win: Window,
  desktop: boolean
) {
  const url = new URL(win.location.href)
  const input = entryAddress(url, desktop)
  if (desktop && !url.hash) input.pathname = '/'
  const initial = initialEntry(input, win.history.state)
  const href = (visit: Visit) => (desktop ? '#' : '') + publicPath(visit)
  let visit: Visit | undefined
  let traversing = false
  function publish(next: Visit, push: boolean) {
    visit = next
    if (push) win.history.pushState(next, '', href(next))
    else win.history.replaceState(next, '', href(next))
  }
  const navigation = createNavigation(screens, initial, {
    origin: desktop ? 'https://app.zoo.dev' : url.origin,
    go: (delta) => win.history.go(delta),
    external: (target) => win.location.replace(target),
    href: (entry) => href(visitFor(entry)),
    publish(entry, change) {
      const next = visitFor(entry)
      if (change === 'POP') visit = next
      else
        publish(
          next,
          change === 'PUSH' &&
            shellAddress(entry.pathname).dialog !== PATHS.TELEMETRY
        )
      traversing = false
    },
  })
  function start(
    service: RouterRegistryService,
    selection: () => ActiveWorkspace | undefined
  ) {
    function traverse(event: PopStateEvent) {
      const entry = restoreVisit(event.state)
      if (!entry) return
      traversing = true
      void navigation.select(entry, 'POP').catch(reportRejection)
    }
    win.addEventListener('popstate', traverse)
    const unsubscribe = navigation.presentation.subscribe((next) => {
      if (next) service.commit(next.entry)
    })
    const stop = effect(() => {
      const active = selection()
      if (!active || !visit || traversing || active.entryKey !== visit.key)
        return
      const workspace = active.workspace.id
      if (visit.tabId !== active.tabId || visit.workspace !== workspace)
        publish({ ...visit, tabId: active.tabId, workspace }, false)
    })
    void navigation.start().catch(reportRejection)
    const reset = service.connect(navigation.navigate, navigation.cancelPending)
    return () => {
      win.removeEventListener('popstate', traverse)
      reset()
      stop()
      unsubscribe()
      navigation.dispose()
    }
  }
  return { navigation, start }
}
