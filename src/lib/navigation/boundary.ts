import { externalLink, resumeSignIn } from '@src/lib/navigation/signIn'
import type { LaunchInstructions } from '@src/lib/navigation/registry/launch'
import { readLaunch } from '@src/lib/navigation/launch'
import type { Entry } from '@src/lib/navigation/entry'
import type { ScopeAddresses } from '@src/lib/workspaces/registry/scopeAddresses'
import { reportRejection } from '@src/lib/trap'
import {
  batch,
  effect,
  signal,
  type ReadonlySignal,
} from '@preact/signals-core'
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
  const restoration = signal(0)
  let restoring:
    | { target: Visit; writes: Array<() => void>; timer: number }
    | undefined
  const initialPosition =
    readVisit(win.history.state, contributions.peek(), launches.peek())?.visit
      .position ?? 0
  function publish(next: Visit, push: boolean) {
    const position =
      traversal?.visit.position ?? visit?.position ?? initialPosition
    const record = { ...next, position: push ? position + 1 : position }
    visit = record
    const write = () => {
      if (push) win.history.pushState(record, '', href(record))
      else win.history.replaceState(record, '', href(record))
    }
    if (restoring) restoring.writes.push(write)
    else write()
  }
  function finishRestore(arrived: boolean) {
    if (!restoring) return
    const { target, writes, timer } = restoring
    restoring = undefined
    win.clearTimeout(timer)
    if (!arrived) win.history.replaceState(target, '', href(target))
    for (const write of writes) write()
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
      readLaunch(entry.search, instructions(entry), contributions.peek()),
    addresses,
    origin: desktop ? 'https://app.zoo.dev' : url.origin,
    go: (delta) => win.history.go(delta),
    restore() {
      const target = traversal?.visit.position
      traversal = undefined
      if (!visit) return
      if (
        target === undefined ||
        visit.position === undefined ||
        target === visit.position
      ) {
        // Older visits have no position from which to undo a traversal.
        publish(visit, false)
        restoration.value = restoration.peek() + 1
        return
      }
      // Do not replace the entry the user may want to revisit with Back.
      // Out-of-range travel does not dispatch popstate. Never leave future
      // publications waiting indefinitely for a missing browser entry.
      restoring = {
        target: visit,
        writes: [],
        timer: win.setTimeout(() => finishRestore(false), 1000),
      }
      const delta = visit.position - target
      restoration.value = restoration.peek() + 1
      win.history.go(delta)
    },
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
    selection: () => ActiveWorkspace | undefined,
    beginVisit?: () => void
  ) {
    function traverse(event: PopStateEvent) {
      let state: unknown = event.state
      if (restoring) {
        const next = readVisit(state, contributions.peek(), launches.peek())
        if (!next || next.entry.key === restoring.target.key) {
          finishRestore(!!next)
          return
        }
        // A different traversal superseded the restoration.
        win.clearTimeout(restoring.timer)
        restoring = undefined
      }
      if (state === null && !desktop && visit) {
        // A browser fragment navigation creates a history entry without Zoo state.
        const { pathname, search, hash } = win.location
        const dialog = activeDialog(search)
        if (
          (dialog &&
            !visit.entryFields.some((field) => field.key === dialog)) ||
          pathname + search !== publicPath(visit).split('#')[0] ||
          hash === visit.hash
        )
          return
        if (!dialog) {
          // A native anchor advances history without loading the project again.
          visit = { ...visit, hash, position: (visit.position ?? 0) + 1 }
          win.history.replaceState(visit, '')
          const current = navigation.presentation.peek()
          if (current?.entry.key === visit.key) {
            const entry = { ...current.entry, hash }
            captured.set(entry, instructions(current.entry))
            navigation.presentation.value = { ...current, entry }
          }
          return
        }
        state = {
          ...visit,
          hash,
          position: (visit.position ?? 0) + 1,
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
      // Back and Forward supersede delayed actions on the outgoing screen
      // as soon as traversal starts, even if the new project loads slowly.
      beginVisit?.()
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
      // Canceling Back keeps the same presentation. Re-read workspace and URL
      // fields that changed during traversal, after writes can be queued safely.
      void restoration.value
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
      if (restoring) win.clearTimeout(restoring.timer)
      reset()
      stop()
      unsubscribe()
      navigation.dispose()
    }
  }
  return { navigation, start }
}
