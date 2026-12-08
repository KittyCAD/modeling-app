import type { BrowserContext } from '@playwright/test'

/** Keep Vite's dev-only socket from reloading the page when the browser comes online. */
export async function isolateViteHmr(context: BrowserContext) {
  await context.routeWebSocket(
    (url) =>
      url.hostname === 'localhost' &&
      url.pathname === '/' &&
      url.searchParams.has('token'),
    (socket) => socket.send(JSON.stringify({ type: 'connected' }))
  )
}
