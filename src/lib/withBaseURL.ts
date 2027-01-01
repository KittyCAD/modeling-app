import env from '@src/env'

export function withAPIBaseURL(path: string): string {
  return env().VITE_ZOO_API_BASE_URL + path
}

export function withSiteBaseURL(path: string): string {
  return env().VITE_ZOO_SITE_BASE_URL + path
}

export function withKittycadWebSocketURL(qs: string): string {
  const url = mergeQueryString(env().VITE_KITTYCAD_WEBSOCKET_URL, qs)
  const params = new URLSearchParams(globalThis.location?.search)
  const pool = params.get('pool')
  if (
    params.has('drawing-spike') &&
    pool &&
    /^pr-[1-9]\d*$/.test(pool) &&
    url.startsWith('wss://api.dev.zoo.dev/')
  ) {
    const target = new URL(url)
    target.searchParams.set('pool', pool)
    return target.href
  }
  return url
}

export function withZookeeperWebSocketURL(
  conversationId?: string,
  { useLegacyReplay = false, includeAttachmentIds = false } = {}
): string {
  const url = env().VITE_ZOOKEEPER_WEBSOCKET_URL
  if (!conversationId) return url ?? ''
  const params = new URLSearchParams({
    conversation_id: conversationId,
    replay: 'true',
    replay_attachment_mode: 'metadata_only',
  })
  if (!useLegacyReplay) {
    params.set('replay_pagination', 'true')
    if (includeAttachmentIds) params.set('replay_attachment_ids', 'true')
  }
  return mergeQueryString(url, `?${params}`)
}

function mergeQueryString(url: string | undefined, qs: string): string {
  if (!url) {
    return ''
  }
  // Append to existing query string if it exists
  if (url.includes('?') && qs.startsWith('?')) {
    return url + qs.replace(/^\?/, '&')
  }
  return url + qs
}
