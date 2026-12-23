import type { PendingLaunch } from '@src/lib/navigation/launch'
import { reportRejection } from '@src/lib/trap'
import { signal } from '@preact/signals-core'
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
  request: Request
  params: Record<string, string | undefined>
}
export type Load = (input: LoadInput) => unknown
export function redirect(destination: string) {
  return new Response(null, { status: 302, headers: { Location: destination } })
}

/** A workspace keeps its mounted view across changes to its dialog. */
export type Screen = {
  path: string
  loader?: Load
  element?: ReactNode
  dialogs?: Record<string, ReactNode>
}
export type Change = 'PUSH' | 'REPLACE' | 'POP'
type HistoryPort = {
  launch: (entry: Entry) => PendingLaunch | undefined
  selectPath?: (path: string) => { pathname: string; owner?: object }
  origin: string
  go: (delta: number) => void | Promise<void>
  publish: (entry: Entry, change: Change) => void
  external: (url: string) => void
  href: (entry: Entry) => string
}

function match(screens: Screen[], pathname: string) {
  const exact = screens.find((screen) => screen.path === pathname)
  if (exact) return { screen: exact, params: {} }
  const path = pathname.replace(/\/$/, '')
  const legacy = /^\/file\/([^/]+)(?:\/(.*))?$/.exec(pathname)
  const params: LoadInput['params'] = {}
  for (const screen of screens) {
    if (screen.path === '*') continue
    if (legacy && screen.path === '/file/:id/*') {
      params.id = decodeURIComponent(legacy[1])
      params['*'] = legacy[2]
      return { screen, params }
    }
    const [prefix, name] = screen.path.split('/:')
    if (name) {
      if (!path.startsWith(prefix + '/')) continue
      const value = path.slice(prefix.length + 1)
      if (!value || value.includes('/')) continue
      params[name] = decodeURIComponent(value)
    } else if (path !== prefix) continue
    return { screen, params }
  }
  return { screen: screens.find((screen) => screen.path === '*'), params }
}

function intent(entry: Entry) {
  const params = new URLSearchParams(entry.search)
  for (const key of Object.values(dialogs)) params.delete(key)
  params.sort()
  return entry.pathname + '?' + params.toString()
}
export type Presentation = {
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
  let cancellable: AbortController | undefined
  let committed: Screen | undefined
  let disposed = false
  async function select(
    entry: Entry,
    change: Change,
    redirects = 0,
    onCommit?: () => void
  ) {
    if (disposed) return
    entry = readBookmark(entry)
    pending?.abort()
    const controller = new AbortController()
    const { signal } = controller
    pending = controller
    cancellable =
      change === 'POP' || !presentation.peek() ? undefined : controller
    const previous = presentation.peek()
    let dialog: string | undefined
    let failure: Presentation['failure']
    let screen: Screen | undefined
    try {
      const requested = entry
      const selection = history.selectPath?.(requested.pathname)
      const pathname = selection?.pathname
      if (pathname && pathname !== entry.pathname)
        entry = { ...entry, pathname }
      const matchResult = match(screens, entry.pathname)
      screen = matchResult.screen
      dialog = activeDialog(entry.search)
      const { params } = matchResult
      const keep =
        previous &&
        !previous.failure &&
        screen === committed &&
        pathOf(entry) !== pathOf(previous.entry) &&
        (dialog || activeDialog(previous.entry.search)) &&
        intent(previous.entry) === intent(entry)
      if (screen?.loader && !keep) {
        const request = new Request(new URL(pathOf(entry), history.origin), {
          signal,
        })
        const result = await screen.loader({ request, params })
        if (signal.aborted) return
        // A removed format cannot commit a late load or redirect the next visit.
        const current = history.selectPath?.(requested.pathname)
        if (
          current?.owner !== selection?.owner ||
          current?.pathname !== pathname
        ) {
          entry = requested
          failure = {
            error: new Error('The address provider changed while loading'),
          }
        } else if (
          result instanceof Response &&
          result.status >= 300 &&
          result.status < 400
        ) {
          const target = result.headers.get('Location')
          if (target) {
            const url = new URL(target, request.url)
            if (redirects >= 20) {
              failure = { error: new Error('Too many navigation redirects') }
            } else if (url.protocol !== 'https:' && url.protocol !== 'http:') {
              failure = { error: new Error('Unsupported redirect protocol') }
            } else if (url.origin !== history.origin) {
              pending = undefined
              history.external(url.href)
              return
            } else {
              // Redirects finish the original action without adding intermediate visits.
              return select(
                entryFor(pathOf(url), entry),
                change === 'POP' ? 'REPLACE' : change,
                redirects + 1
              )
            }
          }
        }
      }
    } catch (error) {
      failure = { error }
    }
    if (signal.aborted) return
    pending = undefined
    cancellable = undefined
    if (failure && onCommit) {
      // A failed close must leave the outgoing tab and its visit intact.
      reportRejection(failure.error)
      return
    }
    committed = screen
    // Failed opens retain their address without adding a visit or discarding Forward.
    history.publish(entry, failure && change === 'PUSH' ? 'REPLACE' : change)
    presentation.value = failure
      ? { entry, view: null, failure }
      : {
          entry,
          launch: history.launch(entry),
          view: screen?.element,
          dialog: dialog ? screen?.dialogs?.[dialog] : undefined,
        }
    if (!failure) onCommit?.()
  }
  function navigate(to: Destination | number, options?: NavigationOptions) {
    if (typeof to === 'number') return history.go(to)
    return select(
      entryFor(to, presentation.peek()?.entry ?? initial, options?.state),
      options?.replace ? 'REPLACE' : 'PUSH',
      0,
      options?.onCommit
    )
  }
  return {
    presentation,
    navigate,
    select,
    start: () => select(initial, 'REPLACE'),
    cancelPending: () => {
      if (pending && pending === cancellable) {
        pending.abort()
        pending = undefined
        cancellable = undefined
      }
    },
    get loading() {
      return !!pending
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
