import env, { readEnginePool } from '@src/env'

export function withAPIBaseURL(path: string): string {
  return env().VITE_ZOO_API_BASE_URL + path
}

export function withSiteBaseURL(path: string): string {
  return env().VITE_ZOO_SITE_BASE_URL + path
}

export function withKittycadWebSocketURL(qs: string): string {
  const url = mergeQueryString(env().VITE_KITTYCAD_WEBSOCKET_URL, qs)
  const pool = readEnginePool()
  if (pool && url.startsWith('wss://api.dev.zoo.dev/')) {
    const target = new URL(url)
    // The API selects the PR's CPU or GPU deployment from geometry_only.
    target.searchParams.delete('pool')
    target.searchParams.set('pr', pool.slice(3))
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
