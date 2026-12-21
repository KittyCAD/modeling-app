import { withKittycadWebSocketURL } from '@src/lib/withBaseURL'

// A new connection option needs a handoff policy. Only settings that the
// incoming scene can apply to a live connection may differ during reuse.
const parameterPolicy = {
  video_res_width: 'resize',
  video_res_height: 'resize',
  geometry_only: 'reconnect',
  webrtc: 'reconnect',
  post_effect: 'reconnect',
  show_grid: 'reconnect',
  // Each execution sets the version via set_kcl_version or the uploaded entrypoint.
  kcl_version: 'update',
} as const satisfies Record<string, 'resize' | 'update' | 'reconnect'>

export function engineWebSocketURL(
  parameters: Partial<
    Record<keyof typeof parameterPolicy, string | number | boolean>
  >
) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(parameters)) {
    if (value !== undefined) query.set(key, String(value))
  }
  return withKittycadWebSocketURL(`?${query}`)
}

/** Keep the origin, path and any options supplied by the deployment in the comparison. */
export function engineEndpoint(url: string) {
  const endpoint = new URL(url)
  for (const [key, policy] of Object.entries(parameterPolicy)) {
    if (policy !== 'reconnect') endpoint.searchParams.delete(key)
  }
  return endpoint.href
}
