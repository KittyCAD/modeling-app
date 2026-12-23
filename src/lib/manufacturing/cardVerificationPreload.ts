import { ipcRenderer } from 'electron'

// Sandboxed preload for the verification page only. Never expose Studio's bridge.
const origin = window.location.origin
function onReady(event: MessageEvent) {
  if (event.source !== window || event.origin !== origin) return
  if (event.data?.type !== 'zoo-verification-ready') return

  window.removeEventListener('message', onReady)
  ipcRenderer.once('factory-card-secret', (_, clientSecret: string) => {
    window.addEventListener('message', onResult)
    window.postMessage({ type: 'zoo-verify-card', clientSecret }, origin)
  })
  ipcRenderer.send('factory-card-ready')
}

function onResult(event: MessageEvent) {
  if (event.source !== window || event.origin !== origin) return
  if (event.data?.type !== 'zoo-verification-result') return

  window.removeEventListener('message', onResult)
  ipcRenderer.send('factory-card-result', event.data.verified === true)
}

if (process.isMainFrame && window.location.protocol === 'https:') {
  window.addEventListener('message', onReady)
}
