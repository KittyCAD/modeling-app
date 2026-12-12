import type { IdentityProvider } from './contract.ts'

const clientId = '2af127fb-e14e-400a-9c57-a9ed08d1a5b7'
const api = import.meta.env.VITE_ZOO_AUTH_API ?? 'https://api.dev.zoo.dev'
const endpoint = (path: string) => new URL(path, api)
export const zooEnvironment = endpoint('/').hostname.replace(/^api\./, '')

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {}
}

async function payload(response: Response) {
  return object(await response.json().catch(() => undefined))
}

function post(path: string, fields: Record<string, string>, signal?: AbortSignal) {
  return fetch(endpoint(path), {
    method: 'POST', body: new URLSearchParams({ client_id: clientId, ...fields }),
    signal, cache: 'no-store',
  })
}

function delay(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted()
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort)
      resolve()
    }, ms)
    function abort() {
      clearTimeout(timer)
      reject(signal.reason)
    }
    signal.addEventListener('abort', abort, { once: true })
  })
}

function trustedVerificationUrl(input: string) {
  const url = new URL(input)
  if (url.protocol !== 'https:' || !(url.hostname === 'zoo.dev' || url.hostname.endsWith('.zoo.dev'))) {
    throw new Error('Zoo returned an unexpected verification link.')
  }
  return url.href
}

export const zooIdentity: IdentityProvider = {
  id: 'zoo',
  label: 'Zoo',
  async begin(signal) {
    const response = await post('/oauth2/device/auth', {}, signal)
    const data = await payload(response)
    const verification = data.verification_uri_complete ?? data.verification_uri
    if (!response.ok || typeof data.device_code !== 'string' || typeof data.user_code !== 'string'
      || typeof verification !== 'string' || typeof data.expires_in !== 'number'
      || !Number.isFinite(data.expires_in) || data.expires_in <= 0) {
      throw new Error('Could not start Zoo sign-in. Try again from localhost:3000 with the Zoo development API.')
    }
    const deviceCode = data.device_code
    const expires = Date.now() + data.expires_in * 1000
    let interval = typeof data.interval === 'number' && Number.isFinite(data.interval)
      ? Math.max(1, data.interval) * 1000 : 5000

    return {
      code: data.user_code,
      verificationUrl: trustedVerificationUrl(verification),
      async complete(signal) {
        while (Date.now() + interval < expires) {
          await delay(interval, signal)
          const response = await post('/oauth2/device/token', {
            grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: deviceCode,
          }, signal)
          const result = await payload(response)
          if (result.error === 'authorization_pending') continue
          if (result.error === 'slow_down') {
            interval += 5000
            continue
          }
          if (!response.ok || typeof result.access_token !== 'string') {
            throw new Error('Zoo sign-in was declined or timed out. Start again to retry.')
          }
          const token = result.access_token
          const request = (path: string, signal: AbortSignal) => {
            const url = endpoint(path)
            if (!path.startsWith('/') || url.origin !== endpoint('/').origin) {
              throw new Error('Zoo requests must stay on the configured API origin.')
            }
            return fetch(url, {
              headers: { Authorization: `Bearer ${token}` }, signal, cache: 'no-store', redirect: 'error',
            })
          }
          const openSocket = (path: string, parameters: URLSearchParams, signal: AbortSignal) => {
            signal.throwIfAborted()
            const url = endpoint(path)
            if (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
              throw new Error('Zoo WebSocket services require a secure connection.')
            }
            url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
            url.search = parameters.toString()
            const socket = new WebSocket(url)
            socket.binaryType = 'arraybuffer'
            const close = () => socket.close()
            socket.addEventListener('open', () => {
              socket.send(JSON.stringify({ type: 'headers', headers: { Authorization: `Bearer ${token}` } }))
            }, { once: true, signal })
            signal.addEventListener('abort', close, { once: true })
            socket.addEventListener('close', () => signal.removeEventListener('abort', close), { once: true })
            return socket
          }
          const openConversation = (id: string, signal: AbortSignal) => openSocket('/ws/ml/copilot',
            new URLSearchParams({
              conversation_id: id, replay: 'true', replay_pagination: 'true', replay_attachment_mode: 'metadata_only',
            }), signal)
          const openModeling = (version: string | undefined, signal: AbortSignal) => {
            const parameters = new URLSearchParams({ geometry_only: 'true', webrtc: 'false' })
            if (version) parameters.set('kcl_version', version)
            return openSocket('/ws/modeling/commands', parameters, signal)
          }
          const revoke = async () => {
            const revoked = await fetch(endpoint('/oauth2/token/revoke'), {
              method: 'POST',
              headers: { Authorization: `Bearer ${token}` },
              body: new URLSearchParams({ token, client_id: clientId }),
              cache: 'no-store',
            })
            if (!revoked.ok) throw new Error('Signed out here, but Zoo could not revoke the session.')
          }
          try {
            const profile = await request('/user', signal)
            const user = await payload(profile)
            if (!profile.ok || typeof user.id !== 'string') throw new Error('Could not load the Zoo account.')
            const email = typeof user.email === 'string' ? user.email : undefined
            const name = typeof user.name === 'string' && user.name.trim() ? user.name : email ?? 'Zoo account'
            return { identity: { provider: 'zoo', id: user.id, name, email }, request, openConversation, openModeling, revoke }
          } catch (error) {
            void revoke().catch(() => {})
            throw error
          }
        }
        throw new Error('The Zoo sign-in code expired. Start again for a new code.')
      },
    }
  },
}
