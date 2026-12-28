import type {
  LaunchInstruction,
  LaunchInstructions,
} from '@src/lib/navigation/registry/launch'
import type { Persistence } from '@src/lib/navigation/registry/persistence'
import {
  ASK_TO_OPEN_QUERY_PARAM,
  IMMEDIATE_SIGN_IN_IF_NECESSARY_QUERY_PARAM,
  VERCEL_PLAYWRIGHT_TOKEN_QUERY_PARAM,
} from '@src/lib/constants'
// Older command links encode arguments before passing them to URLSearchParams.
export function argument(value: string) {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/** An import can precede a command and prompt. Consumption removes only the
 * first instruction, while publication omits every instruction in the link. */
function matches(
  params: URLSearchParams,
  launches: LaunchInstructions,
  owners: Persistence
) {
  const active = launches.filter((item) => item.matches(params))
  const claimed = new Set(active.flatMap((item) => item.keys))
  for (const owner of owners) if (owner.kind === 'entry') claimed.add(owner.key)
  return active.map((owner) => {
    const keys = new Set(owner.keys)
    if (owner.takesArgument) {
      for (const key of params.keys()) {
        if (
          !claimed.has(key) &&
          !key.startsWith('ui.') &&
          owner.takesArgument(key)
        )
          keys.add(key)
      }
    }
    return { owner, keys }
  })
}

export type PendingLaunch = {
  owner: LaunchInstruction
  params: URLSearchParams
  rest: string
  invalidate: () => void
  claim: () => boolean
}

export function readLaunch(
  search: string,
  desktop: boolean,
  launches: LaunchInstructions,
  owners: Persistence
): PendingLaunch | undefined {
  const params = new URLSearchParams(search)
  if (!desktop && params.has(ASK_TO_OPEN_QUERY_PARAM)) return
  const first = matches(params, launches, owners)[0]
  if (!first) return
  const fields = new URLSearchParams()
  for (const [key, value] of params) {
    if (first.keys.has(key)) fields.append(key, value)
  }
  for (const key of first.keys) params.delete(key)
  // Consumers share one claim, even if two conversation panes mount together.
  let claimed = false
  return {
    owner: first.owner,
    params: fields,
    rest: params.toString(),
    invalidate() {
      claimed = true
    },
    claim() {
      if (claimed) return false
      claimed = true
      return true
    },
  }
}

export function splitLaunch(
  search: string,
  launches: LaunchInstructions,
  owners: Persistence
) {
  const params = new URLSearchParams(search)
  const instructions = new URLSearchParams()
  for (const { keys } of matches(params, launches, owners)) {
    for (const key of keys) {
      for (const value of params.getAll(key)) instructions.append(key, value)
      params.delete(key)
    }
  }
  return { params, instructions }
}

export function persistentQuery(
  search: string,
  launches: LaunchInstructions,
  owners: Persistence
) {
  const { params } = splitLaunch(search, launches, owners)
  for (const key of [...params.keys()]) {
    if (key.startsWith('ui.')) params.delete(key)
  }
  params.delete(ASK_TO_OPEN_QUERY_PARAM)
  params.delete(IMMEDIATE_SIGN_IN_IF_NECESSARY_QUERY_PARAM)
  params.delete(VERCEL_PLAYWRIGHT_TOKEN_QUERY_PARAM)
  if (params.get('action') === 'new-token') params.delete('action')
  return params
}
