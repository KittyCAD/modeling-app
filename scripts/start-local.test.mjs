import assert from 'node:assert/strict'
import { test } from 'node:test'
import { localSignIn } from './start-local.mjs'

const dev = { VITE_ZOO_BASE_DOMAIN: 'dev.zoo.dev' }

test('a configured token never reads the main checkout', () => {
  for (const key of ['VITE_ZOO_API_TOKEN', 'VITE_KITTYCAD_API_TOKEN']) {
    const result = localSignIn({ ...dev, [key]: 'current' }, assert.fail)
    assert.equal(result.source, 'current checkout or shell')
    assert.equal(result.token, undefined)
  }
})

test('only the preferred token is inherited from the main checkout', () => {
  const login = localSignIn(dev, () => ({
    ...dev,
    VITE_ZOO_API_TOKEN: 'primary',
    VITE_KITTYCAD_API_TOKEN: 'legacy',
    VITE_UNRELATED: 'other',
  }))
  assert.deepEqual(login, { source: 'main checkout', token: 'primary' })
})

test('missing tokens point to the ignored environment file', () => {
  for (const main of [undefined, dev]) {
    assert.throws(
      () => localSignIn(dev, () => main),
      /VITE_ZOO_API_TOKEN in \.env\.development\.local/
    )
  }
})

test('a different domain or endpoint on either side prevents reuse', () => {
  for (const override of [
    { VITE_ZOO_BASE_DOMAIN: 'zoo.dev' },
    { VITE_ZOO_API_BASE_URL: 'https://example.com' },
    { VITE_KITTYCAD_WEBSOCKET_URL: 'wss://example.com' },
    { VITE_ZOOKEEPER_WEBSOCKET_URL: 'wss://example.com' },
    { VITE_MLEPHANT_WEBSOCKET_URL: 'wss://example.com' },
  ]) {
    assert.throws(
      () => localSignIn({ ...dev, ...override }, assert.fail),
      /custom endpoints/
    )
    assert.throws(
      () =>
        localSignIn(dev, () => ({
          ...dev,
          ...override,
          VITE_ZOO_API_TOKEN: 'other',
        })),
      /different endpoints/
    )
  }
})
