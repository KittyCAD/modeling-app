import { externalLink, resumeSignIn } from '@src/lib/navigation/signIn'
import type { LaunchInstructions } from '@src/lib/navigation/registry/launch'
import { readLaunch } from '@src/lib/navigation/launch'
import type { Entry } from '@src/lib/navigation/entry'
import type { ScopeAddresses } from '@src/lib/workspaces/registry/scopeAddresses'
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
import { activeDialog } from '@src/lib/navigation/paths'
import { splitFields, restoreFields } from '@src/lib/navigation/fields'
import type { Persistence } from '@src/lib/navigation/registry/persistence'
import { createNavigation, type Screen } from '@src/lib/navigation/navigation'

/** Read the document once. Subsequent traversal carries a complete Zoo visit. */
export function createBrowserBoundary(
  screens: Screen[],
  win: Window,
  desktop: boolean,
  contributions: ReadonlySignal<Persistence>,
  addresses: ScopeAddresses,
  launches: ReadonlySignal<LaunchInstructions>
) {
  const url = new URL(win.location.href)
  const input = entryAddress(url, desktop)
  if (desktop && !url.hash) input.pathname = '/'
  const { fields } = splitFields(input.search)
  const initial = initialEntry(
    input,
    win.history.state,
    contributions.peek(),
    launches.peek()
  )
  initial.search = splitFields(initial.search).search
  const href = (visit: Visit) => (desktop ? '#' : '') + publicPath(visit)
  let visit: Visit | undefined
  let traversal: ReturnType<typeof readVisit>
  function publish(next: Visit, push: boolean) {
    visit = next
    if (push) win.history.pushState(next, '', href(next))
    else win.history.replaceState(next, '', href(next))
  }
  // Keep the original ownership for each entry. Removing an extension must
  // never make its private launch parameters appear in a later publication.
  const captured = new WeakMap<Entry, LaunchInstructions>()
  function instructions(entry: Entry) {
    const current = captured.get(entry) ?? launches.peek()
    captured.set(entry, current)
    return current
  }
  const navigation = createNavigation(screens, initial, {
    launch: (entry) =>
      readLaunch(
        entry.search,
        desktop,
        instructions(entry),
        contributions.peek()
      ),
    addresses,
    origin: desktop ? 'https://app.zoo.dev' : url.origin,
    go: (delta) => win.history.go(delta),
    externalLink: (target) =>
      externalLink(target, win, launches.peek(), contributions.peek()),
    external: (target) => win.location.replace(target),
    href: (entry) =>
      href(
        visitFor(
          entry,
          contributions.value,
          addresses.value.publish,
          launches.value
        )
      ),
    publish(entry, change) {
      const owners = contributions.peek()
      if (change === 'POP' && traversal?.entry.key === entry.key) {
        // Only the winning traversal may restore feature state.
        const values = new URLSearchParams(traversal.visit.fields)
        batch(() => restoreFields(owners, values))
        visit = traversal.visit
      } else {
        const next = visitFor(
          entry,
          owners,
          addresses.peek().publish,
          instructions(entry)
        )
        const transient =
          activeDialog(entry.search) &&
          !next.entryFields.some(
            ({ key }) => key === activeDialog(entry.search)
          )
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
      let state: unknown = event.state
      if (state === null && !desktop && visit) {
        // A browser fragment navigation creates a history entry without Zoo state.
        const { pathname, search, hash } = win.location
        const dialog = activeDialog(search)
        if (
          !dialog ||
          !visit.entryFields.some((field) => field.key === dialog) ||
          pathname + search !== publicPath(visit).split('#')[0] ||
          hash === visit.hash
        )
          return
        state = {
          ...visit,
          hash,
          key: crypto.randomUUID(),
          entryFields: visit.entryFields.map((field) =>
            field.key === dialog
              ? { key: field.key, value: field.value }
              : field
          ),
        }
      }
      const next = readVisit(state, contributions.peek(), launches.peek())
      if (!next) return
      traversal = next
      void navigation
        .select(next.entry, event.state === null ? 'REPLACE' : 'POP')
        .catch(reportRejection)
    }
    if (!desktop)
      resumeSignIn(win, url, initial, launches.peek(), contributions.peek())
    batch(() => restoreFields(contributions.peek(), fields))
    win.addEventListener('popstate', traverse)
    const unsubscribe = navigation.presentation.subscribe((next) => {
      if (next) service.commit(next.entry)
    })
    const stop = effect(() => {
      const entry = navigation.presentation.value?.entry
      if (!entry || !visit || traversal || entry.key !== visit.key) return
      const active = selection()
      const next = visitFor(
        entry,
        contributions.value,
        addresses.value.publish,
        instructions(entry)
      )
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
