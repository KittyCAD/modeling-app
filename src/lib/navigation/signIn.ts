import type { LaunchInstructions } from '@src/lib/navigation/registry/launch'
import type { Persistence } from '@src/lib/navigation/registry/persistence'
import { splitLaunch } from '@src/lib/navigation/launch'
import { PATHS } from '@src/lib/navigation/paths'
import type { Entry } from '@src/lib/navigation/entry'
import { VERCEL_PLAYWRIGHT_TOKEN_QUERY_PARAM } from '@src/lib/constants'

const returnKey = 'zoo-auth-return'
const storageKey = 'zoo.pendingSignInLaunch'

/** A live sign-in entry may contain a command in its nested callback.
 * Its visit and shareable link may only contain the destination. */
export function publicCallback(
  value: string,
  launches: LaunchInstructions,
  owners: Persistence
) {
  const relative = value.startsWith('/') && !value.startsWith('//')
  const url = URL.parse(value, relative ? 'https://app.zoo.dev' : undefined)
  if (!url) return { callback: value }
  const { params, instructions } = splitLaunch(url.search, launches, owners)
  const token = params.has(VERCEL_PLAYWRIGHT_TOKEN_QUERY_PARAM)
  if (!instructions.size && !token) return { callback: value }
  params.delete(VERCEL_PLAYWRIGHT_TOKEN_QUERY_PARAM)
  url.search = params.toString()
  const callback = relative ? url.pathname + url.search + url.hash : url.href
  return { callback, instructions }
}

/** Leave the document only after saving the instructions for this tab.
 * Rendering or copying the link never writes storage or grants a return. */
export function externalLink(
  target: string,
  win: Window,
  launches: LaunchInstructions,
  owners: Persistence
) {
  const url = URL.parse(target)
  const raw = url?.searchParams.get('callbackUrl')
  if (!url || url.pathname !== PATHS.SIGN_IN || !raw)
    return { href: target, depart: () => target }
  const { callback, instructions } = publicCallback(raw, launches, owners)
  url.searchParams.set('callbackUrl', callback)
  const href = url.href
  return {
    href,
    depart() {
      const destination = URL.parse(callback)
      if (
        !instructions?.size ||
        !destination ||
        destination.origin !== win.location.origin
      )
        return href
      const id = crypto.randomUUID()
      destination.searchParams.set(returnKey, id)
      try {
        win.sessionStorage.setItem(
          storageKey,
          JSON.stringify({
            address: destination.href,
            query: instructions.toString(),
          })
        )
      } catch {
        // With storage disabled, sign in without disclosing the instructions.
        return href
      }
      const redirect = new URL(href)
      redirect.searchParams.set('callbackUrl', destination.href)
      return redirect.href
    },
  }
}

/** Claim once at startup. A copied URL, another destination or traversal
 * cannot supply the missing instructions. */
export function resumeSignIn(
  win: Window,
  url: URL,
  entry: Entry,
  launches: LaunchInstructions,
  owners: Persistence
) {
  if (!url.searchParams.has(returnKey)) return
  const query = new URLSearchParams(entry.search)
  query.delete(returnKey)
  try {
    const saved: unknown = JSON.parse(
      win.sessionStorage.getItem(storageKey) ?? 'null'
    )
    if (
      saved &&
      typeof saved === 'object' &&
      'address' in saved &&
      saved.address === url.href &&
      'query' in saved &&
      typeof saved.query === 'string'
    ) {
      win.sessionStorage.removeItem(storageKey)
      // An extension may have disappeared during sign-in. Unclaimed fields
      // must never become ordinary, publishable query parameters.
      const restored = new URLSearchParams(saved.query)
      const { instructions } = splitLaunch(saved.query, launches, owners)
      if (instructions.size === restored.size)
        for (const [key, value] of restored) query.append(key, value)
    }
  } catch {
    // A missing or unreadable handoff still opens the durable destination.
  }
  entry.search = query.size ? '?' + query.toString() : ''
}
