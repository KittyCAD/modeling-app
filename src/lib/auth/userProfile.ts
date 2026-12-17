import { users } from '@kittycad/lib'
import { createKCClient, kcCall } from '@src/lib/kcClient'
import { err, reportRejection } from '@src/lib/trap'

export function fetchUserProfile(
  token: string,
  requestOptions?: Pick<RequestInit, 'signal' | 'cache'>
) {
  return kcCall(() =>
    users.get_user_self({
      client: createKCClient(token, undefined, requestOptions),
    })
  )
}

export function createUsernameCheck(
  token: string,
  onChecked: (hasUsername: boolean) => void
) {
  let request: AbortController | undefined
  return {
    refresh: () => {
      request?.abort()
      request = new AbortController()
      const { signal } = request
      fetchUserProfile(token, { signal, cache: 'no-store' })
        .then((profile) => {
          if (signal.aborted || err(profile)) return
          onChecked(Boolean(profile.username?.trim()))
        })
        .catch(reportRejection)
    },
    cancel: () => request?.abort(),
  }
}
