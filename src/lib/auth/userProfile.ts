import { type Client, users } from '@kittycad/lib'
import { createKCClient, kcCall } from '@src/lib/kcClient'
import { err, reportRejection } from '@src/lib/trap'

export function fetchUserProfile(client: Client) {
  return users.get_user_self({ client })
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
      kcCall(() => {
        const client = createKCClient(token, undefined, {
          signal,
          cache: 'no-store',
        })
        return fetchUserProfile(client)
      })
        .then((profile) => {
          if (signal.aborted || err(profile)) return
          onChecked(Boolean(profile.username?.trim()))
        })
        .catch(reportRejection)
    },
    cancel: () => request?.abort(),
  }
}
