// Build-time trust anchors only. A subdomain of Zoo would inherit session cookies.
export function verificationURL(environment: 'production' | 'development') {
  const live = import.meta.env.VITE_STRIPE_VERIFICATION_ORIGIN
  const dev = import.meta.env.VITE_STRIPE_VERIFICATION_DEV_ORIGIN
  const origin = environment === 'production' ? live : dev
  if (!origin || live === dev || !URL.canParse(origin)) return
  const url = new URL(origin)
  if (
    origin !== url.origin ||
    url.protocol !== 'https:' ||
    url.port ||
    url.hostname.endsWith('.') ||
    /(^|\.)(zoo\.dev|zoogov\.dev|kittycad\.io)$/i.test(url.hostname)
  )
    return
  return url.href
}
