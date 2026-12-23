import { afterEach, expect, it, vi } from 'vitest'
import { verificationURL } from '@src/lib/manufacturing/verificationConfig'
import { verifyCard } from '@src/lib/manufacturing/verifyCard'

vi.mock('@src/env', () => ({
  default: () => ({ VITE_ZOO_API_BASE_URL: 'https://api.dev.zoo.dev' }),
}))

const origin = 'https://verification.example.test'
function setup() {
  vi.stubEnv('VITE_STRIPE_VERIFICATION_DEV_ORIGIN', origin)
  vi.stubEnv('VITE_STRIPE_VERIFICATION_ORIGIN', undefined)
  vi.stubGlobal('origin', 'https://app.dev.zoo.dev')
  const popup = { close: vi.fn(), postMessage: vi.fn(), closed: false }
  const open = vi
    .spyOn(window, 'open')
    .mockReturnValue(popup as unknown as Window)
  function send(type: string, source: unknown = popup, sender = origin) {
    const event = new MessageEvent('message', {
      origin: sender,
      data: { type, verified: true },
    })
    Object.defineProperty(event, 'source', { value: source })
    window.dispatchEvent(event)
  }
  return { open, popup, send }
}
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

it('binds the one-time challenge to the exact window and payment origin', async () => {
  const { open, popup, send } = setup()
  const result = verifyCard('test-challenge', new AbortController().signal)
  expect(open).toHaveBeenCalledWith(origin + '/', '_blank', expect.any(String))
  send('zoo-verification-ready', {}, origin)
  send('zoo-verification-ready', popup, 'https://unrelated.invalid')
  send('zoo-verification-result')
  expect(popup.postMessage).not.toHaveBeenCalled()
  send('zoo-verification-ready')
  send('zoo-verification-ready')
  expect(popup.postMessage).toHaveBeenCalledOnce()
  expect(popup.postMessage).toHaveBeenCalledWith(
    { type: 'zoo-verify-card', clientSecret: 'test-challenge' },
    origin
  )
  send('zoo-verification-result')
  expect(await result).toBe(true)
  expect(popup.postMessage).toHaveBeenLastCalledWith(
    { type: 'zoo-verification-close' },
    origin
  )
})

it('fails closed for the wrong deployment and cancels on teardown', async () => {
  const { popup, send } = setup()
  expect(verificationURL('production')).toBeUndefined()
  const controller = new AbortController()
  const result = verifyCard('test-challenge', controller.signal)
  controller.abort()
  send('zoo-verification-ready')
  expect(await result).toBe(false)
  expect(popup.postMessage).not.toHaveBeenCalled()
  expect(popup.close).toHaveBeenCalledOnce()
})

it.each([
  'https://payments.zoo.dev',
  'https://payments.dev.zoo.dev',
  'https://zoogov.dev',
  'http://verification.example.test',
  'https://verification.example.test/path',
])('rejects unsafe verifier origin %s', (host) => {
  vi.stubEnv('VITE_STRIPE_VERIFICATION_DEV_ORIGIN', host)
  expect(verificationURL('development')).toBeUndefined()
})
