import env from '@src/env'

export function withAPIBaseURL(path: string): string {
  return env().VITE_ZOO_API_BASE_URL + path
}

export function withSiteBaseURL(path: string): string {
  return env().VITE_ZOO_SITE_BASE_URL + path
}

export function withKittycadWebSocketURL(qs: string): string {
  return mergeQueryString(env().VITE_KITTYCAD_WEBSOCKET_URL, qs)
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
