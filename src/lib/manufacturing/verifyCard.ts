import env from '@src/env'
import { verificationURL } from '@src/lib/manufacturing/verificationConfig'

// The verifier reports completion of a bank challenge, never that money moved.
// The caller must reconcile the same attempt with Factory.
export async function verifyCard(
  clientSecret: string,
  signal: AbortSignal
): Promise<boolean> {
  const api = env().VITE_ZOO_API_BASE_URL
  const environment =
    api === 'https://api.zoo.dev'
      ? 'production'
      : api === 'https://api.dev.zoo.dev'
        ? 'development'
        : undefined
  if (!environment || signal.aborted || !clientSecret) return false
  const url = verificationURL(environment)
  if (!url) return false
  const desktop = window.electron
  if (desktop) {
    const cancel = () => desktop.cancelFactoryCardVerification()
    signal.addEventListener('abort', cancel, { once: true })
    try {
      return (
        (await desktop.verifyFactoryCard(clientSecret, environment)) &&
        !signal.aborted
      )
    } catch {
      return false
    } finally {
      signal.removeEventListener('abort', cancel)
    }
  }
  // The challenge page answers only its matching Studio deployment.
  if (
    window.origin !==
    (environment === 'production'
      ? 'https://app.zoo.dev'
      : 'https://app.dev.zoo.dev')
  )
    return false
  const origin = new URL(url).origin
  const popup = window.open(url, '_blank', 'popup,width=520,height=680')
  if (!popup) return false
  return new Promise<boolean>((resolve) => {
    let started = false
    function finish(verified: boolean) {
      clearInterval(poll)
      clearTimeout(timer)
      window.removeEventListener('message', receive)
      signal.removeEventListener('abort', cancel)
      if (started)
        popup?.postMessage({ type: 'zoo-verification-close' }, origin)
      else popup?.close()
      resolve(verified)
    }
    function cancel() {
      finish(false)
    }
    function receive(event: MessageEvent) {
      if (event.source !== popup || event.origin !== origin || signal.aborted)
        return
      if (!started && event.data?.type === 'zoo-verification-ready') {
        started = true
        popup?.postMessage({ type: 'zoo-verify-card', clientSecret }, origin)
      } else if (started && event.data?.type === 'zoo-verification-result') {
        finish(event.data.verified === true)
      }
    }
    const poll = setInterval(() => {
      if (popup.closed) cancel()
    }, 500)
    const timer = setTimeout(cancel, 300000)
    signal.addEventListener('abort', cancel, { once: true })
    window.addEventListener('message', receive)
  })
}
