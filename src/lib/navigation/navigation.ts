import type { ScopeAddresses } from '@src/lib/workspaces/registry/scopeAddresses'
import type { ScopeToken } from '@src/lib/workspaces/registry/tabScopes'
import type { PendingLaunch } from '@src/lib/navigation/launch'
import { reportRejection, trap } from '@src/lib/trap'
import { batch, effect, signal } from '@preact/signals-core'
import type { ReactNode } from 'react'
import {
  entryFor,
  pathOf,
  type Entry,
  type Destination,
  type NavigationOptions,
} from '@src/lib/navigation/entry'
import { activeDialog, dialogs, readBookmark } from '@src/lib/navigation/paths'

export type LoadInput = {
  url: URL
  signal: AbortSignal
  state?: Entry['state']
  traversal?: boolean
  /** Stage a synchronous selection alongside the winning route. Abort releases its pending resources. */
  stageSelection?: (apply: () => Error | undefined) => void
}
export type LoadResult = undefined | { redirect: string }
export type Load = (input: LoadInput) => LoadResult | Promise<LoadResult>
export function redirect(destination: string) {
  return { redirect: destination }
}

/** A workspace keeps its mounted view across changes to its dialog. */
export type Screen = {
  element?: ReactNode
  dialogs?: Record<string, ReactNode>
} & (
  | { path: string; loader?: Load; scope?: never }
  | { scope: ScopeToken; path?: never; loader?: never }
)
export type Change = 'PUSH' | 'REPLACE' | 'POP'
type HistoryPort = {
  launch: (entry: Entry) => PendingLaunch | undefined
  addresses?: ScopeAddresses
  origin: string
  go: (delta: number) => void | Promise<void>
  restore: (displayed: Entry) => void
  publish: (entry: Entry, change: Change) => void
  externalLink: (url: string) => { href: string; depart: () => string }
  external: (url: string) => void
  href: (entry: Entry) => string
}

function match(screens: Screen[], pathname: string) {
  const exact = screens.find((screen) => screen.path === pathname)
  if (exact) return exact
  const path = pathname.replace(/\/$/, '')
  for (const screen of screens) {
    if (!screen.path || screen.path === '*') continue
    if (screen.path.endsWith('/*') && path.startsWith(screen.path.slice(0, -1)))
      return screen
    if (path === screen.path) return screen
  }
  return screens.find((screen) => screen.path === '*')
}

function intent(entry: Entry) {
  const params = new URLSearchParams(entry.search)
  for (const key of Object.values(dialogs)) params.delete(key)
  params.sort()
  return entry.pathname + '?' + params.toString()
}
export type Presentation = {
  scope?: ScopeToken
  launch?: PendingLaunch
  entry: Entry
  view: ReactNode
  dialog?: ReactNode
  failure?: { error: unknown }
}

/** A newer request supersedes pending work. Until it settles the previous screen stays interactive. */
export function createNavigation(
  screens: Screen[],
  initial: Entry,
  history: HistoryPort
) {
  const presentation = signal<Presentation>()
  let pending: AbortController | undefined
  let deferredRefresh: (() => void | Promise<void>) | undefined
  function resumeRefresh() {
    const refresh = deferredRefresh
    deferredRefresh = undefined
    if (refresh) void Promise.resolve(refresh()).catch(reportRejection)
  }
  let cancellable:
    | { entry: Entry; change: Change; refreshIf?: () => boolean }
    | undefined
  let committed: Screen | undefined
  let committedScope: object | undefined
  let disposed = false
  async function select(
    entry: Entry,
    change: Change,
    redirects = 0,
    { canCommit, onCommit, onCancel, refreshIf }: NavigationOptions = {}
  ) {
    if (disposed) return
    entry = readBookmark(entry)
    const interrupted = cancellable
    if (!refreshIf && interrupted?.refreshIf) {
      // A file replacement may already be loading when the user leaves.
      // Retry it only if the outgoing visit survives the switch.
      deferredRefresh = () =>
        navigate(interrupted.entry, {
          state: interrupted.entry.state,
          replace: true,
          refreshIf: interrupted.refreshIf,
        })
    }
    pending?.abort()
    const controller = new AbortController()
    const { signal } = controller
    if (onCancel) signal.addEventListener('abort', onCancel, { once: true })
    pending = controller
    const previous = presentation.peek()
    const request = { entry, change, refreshIf }
    cancellable = previous ? request : undefined
    previous?.launch?.invalidate()
    let dialog: string | undefined
    let failure: Presentation['failure']
    let screen: Screen | undefined
    let applySelection: (() => Error | undefined) | undefined
    let nextScope: object | undefined
    try {
      const requested = entry
      const selection = history.addresses?.peek().select(requested.pathname)
      const pathname = selection?.pathname
      if (pathname && pathname !== entry.pathname)
        entry = { ...entry, pathname }
      const scoped =
        selection?.registration &&
        screens.find((item) => item.scope === selection.registration?.scope)
      screen = scoped ?? match(screens, entry.pathname)
      const load = scoped ? selection?.load : screen?.loader
      dialog = activeDialog(entry.search)
      const keep =
        previous &&
        !previous.failure &&
        screen === committed &&
        committedScope === selection?.registration &&
        pathOf(entry) !== pathOf(previous.entry) &&
        (dialog || activeDialog(previous.entry.search)) &&
        intent(previous.entry) === intent(entry)
      if (load && !keep) {
        const url = new URL(pathOf(entry), history.origin)
        // A scope can write to a session before its load resolves. Cancel it
        // as soon as the registration or the selected address disappears.
        const lifetime = new AbortController()
        const addresses = history.addresses
        const stop =
          addresses &&
          scoped &&
          effect(() => {
            const current = addresses.value.select(requested.pathname)
            if (
              current.registration !== selection?.registration ||
              current.owner !== selection?.owner ||
              current.pathname !== pathname
            )
              lifetime.abort()
          })
        if (stop) signal.addEventListener('abort', stop, { once: true })
        let result: LoadResult
        try {
          result = await load({
            url,
            state: entry.state,
            traversal: change === 'POP',
            stageSelection: (apply) => {
              applySelection = apply
            },
            signal: AbortSignal.any([signal, lifetime.signal]),
          })
        } finally {
          if (stop) {
            signal.removeEventListener('abort', stop)
            stop()
          }
        }
        if (signal.aborted) return
        if (lifetime.signal.aborted) {
          entry = requested
          failure = {
            error: new Error('The address provider changed while loading'),
          }
        } else if (result) {
          const target = new URL(result.redirect, url)
          if (redirects >= 20) {
            failure = { error: new Error('Too many navigation redirects') }
          } else if (
            target.protocol !== 'https:' &&
            target.protocol !== 'http:'
          ) {
            failure = { error: new Error('Unsupported redirect protocol') }
          } else if (target.origin !== history.origin) {
            pending = undefined
            if (applySelection) controller.abort()
            history.external(history.externalLink(target.href).depart())
            return
          } else {
            return select(
              entryFor(pathOf(target), entry),
              change === 'POP' ? 'REPLACE' : change,
              redirects + 1
            )
          }
        }
      }
      if (!failure && canCommit && !canCommit()) {
        pending = undefined
        cancellable = undefined
        controller.abort()
        resumeRefresh()
        return
      }
      nextScope = selection?.registration
    } catch (error) {
      failure = { error }
    }
    if (signal.aborted) return
    pending = undefined
    cancellable = undefined
    if (request.refreshIf && !request.refreshIf()) {
      if (applySelection) controller.abort()
      return
    }
    // Nothing may cancel just the route once the loader selects its project.
    const publish = () => {
      if (applySelection) {
        if (failure) controller.abort()
        else {
          try {
            const error = applySelection()
            if (error) failure = { error }
          } catch (error) {
            failure = { error }
          }
        }
      }
      if (failure && onCommit) {
        // The outgoing visit stays visible, so no error screen will be mounted.
        trap(
          failure.error instanceof Error
            ? failure.error
            : new Error(String(failure.error))
        )
        resumeRefresh()
        return
      }
      deferredRefresh = undefined
      committed = screen
      if (!failure) committedScope = nextScope
      // Failed opens retain their address without adding a visit or discarding Forward.
      history.publish(entry, failure && change === 'PUSH' ? 'REPLACE' : change)
      presentation.value = failure
        ? { entry, view: null, failure }
        : {
            entry,
            launch: history.launch(entry),
            scope: screen?.scope,
            view: screen?.element,
            dialog: dialog ? screen?.dialogs?.[dialog] : undefined,
          }
    }
    if (applySelection) batch(publish)
    else publish()
    // Let route subscribers bind the new workspace before its caller uses it.
    if (!failure) onCommit?.()
  }
  function navigate(to: Destination | number, options?: NavigationOptions) {
    if (typeof to === 'number') return history.go(to)
    const displayed = presentation.peek()?.entry
    const destination = entryFor(to, displayed ?? initial, options?.state)
    if (options?.refreshIf) {
      if (!options.refreshIf()) return
      // Loading an editor can publish the same normalized URL again.
      if (
        cancellable?.refreshIf &&
        pathOf(cancellable.entry) === pathOf(destination)
      ) {
        cancellable.refreshIf = options.refreshIf
        return
      }
      if (pending && !cancellable?.refreshIf) {
        // Only refresh the outgoing address if the user stays on that visit.
        deferredRefresh = () => navigate(to, options)
        return
      }
    }
    // Superseding a traversal also abandons the address the browser moved to.
    if (displayed && cancellable?.change === 'POP') history.restore(displayed)
    return select(
      destination,
      options?.replace ? 'REPLACE' : 'PUSH',
      0,
      options
    )
  }
  return {
    presentation,
    externalLink: history.externalLink,
    navigate,
    select,
    start: () => select(initial, 'REPLACE'),
    cancelPending: (matches?: (entry: Entry) => boolean) => {
      // The visible tab still needs its replacement file if closing fails.
      // A successful departure supersedes the refresh through select().
      if (cancellable?.refreshIf) return
      if (pending && cancellable && (!matches || matches(cancellable.entry))) {
        const { change } = cancellable
        pending.abort()
        pending = undefined
        cancellable = undefined
        // Back and Forward move the browser before the loader has committed.
        const displayed = presentation.peek()
        if (change === 'POP' && displayed) history.restore(displayed.entry)
        resumeRefresh()
      }
    },
    href: (to: Destination) =>
      history.href(entryFor(to, presentation.peek()?.entry ?? initial)),
    dispose() {
      disposed = true
      pending?.abort()
      pending = undefined
    },
  }
}
export type Navigation = ReturnType<typeof createNavigation>
