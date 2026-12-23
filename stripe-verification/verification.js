// Built separately from Studio. Never load Studio's SDK, account or preload here.
const status = document.querySelector('[role=status]')
const key = import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY
import { verificationURL } from '../src/lib/manufacturing/verificationConfig'
const live = location.href === verificationURL('production')
const dev = location.href === verificationURL('development')
const parent = window.opener || window
const origin =
  parent === window
    ? location.origin
    : live
      ? 'https://app.zoo.dev'
      : 'https://app.dev.zoo.dev'

function send(type, verified) {
  parent.postMessage({ type, verified }, origin)
}

async function receive(event) {
  if (
    event.source !== parent ||
    event.origin !== origin ||
    event.data?.type !== 'zoo-verify-card'
  )
    return
  window.removeEventListener('message', receive)
  const { clientSecret } = event.data
  // No third-party script runs before the single-use handshake.
  window.opener = null
  if (parent !== window) {
    window.addEventListener('message', (message) => {
      if (
        message.source === parent &&
        message.origin === origin &&
        message.data?.type === 'zoo-verification-close'
      )
        window.close()
    })
  }
  try {
    if (
      !key?.startsWith(live ? 'pk_live_' : 'pk_test_') ||
      !clientSecret ||
      typeof clientSecret !== 'string'
    )
      throw new Error()
    status.textContent = 'Follow the instructions from your bank.'
    await new Promise((resolve, reject) => {
      const script = document.createElement('script')
      script.src = 'https://js.stripe.com/v3/'
      script.onload = resolve
      script.onerror = reject
      document.head.append(script)
    })
    const result = await window.Stripe(key).handleNextAction({ clientSecret })
    send('zoo-verification-result', !result.error && !!result.paymentIntent)
  } catch {
    send('zoo-verification-result', false)
  }
}

if (window.top === window && (live || dev)) {
  window.addEventListener('message', receive)
  send('zoo-verification-ready')
} else {
  status.textContent =
    'Card verification is unavailable. Return to Studio to check your payment.'
}
