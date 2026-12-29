import type { Address } from '@src/lib/navigation/desktop'

/** One in-process selection. Only the durable subset in Visit crosses the browser boundary. */
export type Entry = Address & {
  key: string
  state?:
    | (Record<string, unknown> & {
        focusProjectId?: string
        revealArea?: { requestId: string; areaId: string }
      })
    | null
}
export type Destination = string | Partial<Address>
export type NavigationOptions = {
  replace?: boolean
  /** Automatic URL updates yield to user navigation and may become obsolete while waiting. */
  refreshIf?: () => boolean
  state?: Entry['state']
  /** Recheck a condition that can change while the destination is loading. */
  canCommit?: () => boolean
  /** Run only after this destination commits, never on failure, cancellation or redirect. */
  onCommit?: () => void
  /** Release work owned by this visit as soon as it is abandoned. */
  onCancel?: () => void
}
export type Navigate = (
  to: Destination | number,
  options?: NavigationOptions
) => void | Promise<void>

export function pathOf({ pathname, search, hash }: Address) {
  return pathname + search + hash
}

export function entryFor(
  to: Destination,
  current: Address,
  state: Entry['state'] = null
): Entry {
  const url = new URL(pathOf(current), 'https://app.zoo.dev')
  if (typeof to === 'string') {
    url.href = new URL(to, url).href
  } else {
    if (to.pathname !== undefined) url.pathname = to.pathname
    url.search = to.search ?? ''
    url.hash = to.hash ?? ''
  }
  const { pathname, search, hash } = url
  return { pathname, search, hash, state, key: crypto.randomUUID() }
}
