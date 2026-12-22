import { reportRejection } from '@src/lib/trap'
import { batch, effect, type ReadonlySignal } from '@preact/signals-core'
import { entryAddress } from '@src/lib/navigation/desktop'
import {
  initialEntry,
  publicPath,
  readVisit,
  visitFor,
  type Visit,
} from '@src/lib/navigation/visit'
import type { ActiveWorkspace } from '@src/lib/workspaces/tabs'
import type { RouterRegistryService } from '@src/lib/navigation/registry/contract'
import { shellAddress } from '@src/lib/navigation/selection'
import { splitFields, restoreFields } from '@src/lib/navigation/fields'
import type { Persistence } from '@src/lib/navigation/registry/persistence'
import { createNavigation, type Screen } from '@src/lib/navigation/navigation'

/** Read the document once. Subsequent traversal carries a complete Zoo visit. */
export function createBrowserBoundary(
  screens: Screen[],
  win: Window,
  desktop: boolean,
  contributions: ReadonlySignal<Persistence>
) {
  const url = new URL(win.location.href)
  const input = entryAddress(url, desktop)
  if (desktop && !url.hash) input.pathname = '/'
  const { fields } = splitFields(input.search)
  const initial = initialEntry(input, win.history.state, contributions.peek())
  initial.search = splitFields(initial.search).search
  const href = (visit: Visit) => (desktop ? '#' : '') + publicPath(visit)
  let visit: Visit | undefined
  let traversal: ReturnType<typeof readVisit>
  function publish(next: Visit, push: boolean) {
    visit = next
    if (push) win.history.pushState(next, '', href(next))
    else win.history.replaceState(next, '', href(next))
  }
  const navigation = createNavigation(screens, initial, {
    origin: desktop ? 'https://app.zoo.dev' : url.origin,
    go: (delta) => win.history.go(delta),
    external: (target) => win.location.replace(target),
    href: (entry) => href(visitFor(entry, contributions.value)),
    publish(entry, change) {
      const owners = contributions.peek()
      if (change === 'POP' && traversal?.entry === entry) {
        // Only the winning traversal may restore feature state.
        const values = new URLSearchParams(traversal.visit.fields)
        batch(() => restoreFields(owners, values))
        visit = traversal.visit
      } else {
        const next = visitFor(entry, owners)
        const transient = shellAddress(entry.pathname).dialog && !next.dialog
        publish(next, change === 'PUSH' && !transient)
      }
      traversal = undefined
    },
  })
  function start(
    service: RouterRegistryService,
    selection: () => ActiveWorkspace | undefined
  ) {
    function traverse(event: PopStateEvent) {
      const owners = contributions.peek()
      let state: unknown = event.state
      // Opening another field on the same dialog creates a browser visit without Studio state.
      if (state === null && !desktop && visit?.dialog) {
        const { pathname, search } = win.location
        if (pathname + search !== publicPath(visit).split('#')[0]) return
        const link = visitFor(initialEntry(win.location, null), owners)
        if (!link.dialog || link.dialog.path !== visit.dialog.path) return
        state = { ...visit, key: link.key, dialog: link.dialog }
      }
      const next = readVisit(state, owners)
      if (!next) return
      traversal = next
      void navigation
        .select(next.entry, event.state === null ? 'REPLACE' : 'POP')
        .catch(reportRejection)
    }
    batch(() => restoreFields(contributions.peek(), fields))
    win.addEventListener('popstate', traverse)
    const unsubscribe = navigation.presentation.subscribe((next) => {
      if (next) service.commit(next.entry)
    })
    const stop = effect(() => {
      const entry = navigation.presentation.value?.entry
      if (!entry || !visit || traversal || entry.key !== visit.key) return
      const active = selection()
      const next = visitFor(entry, contributions.value)
      const selected = active?.entryKey === visit.key
      const tabId = selected ? active.tabId : visit.tabId
      const workspace = selected ? active.workspace.id : visit.workspace
      if (
        visit.tabId !== tabId ||
        visit.workspace !== workspace ||
        publicPath(next) !== publicPath(visit)
      )
        publish({ ...next, tabId, workspace }, false)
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
