import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolveConfig } from 'vite'
import {
  pinAssetUrl,
  vercelDeploymentPinning,
} from '../../vite.deployment-pinning.mts'

const files = new Set([
  'assets/lazy.js',
  'assets/app.js',
  'assets/theme.css',
  'engine.wasm',
])
const pin = (url, base = '/') =>
  pinAssetUrl(url, 'assets/app.js', files, 'dpl_A', base)

test('pins emitted and public assets while preserving query parameters and fragments', () => {
  assert.equal(pin('./lazy.js'), './lazy.js?dpl=dpl_A')
  assert.equal(pin('assets/theme.css'), 'assets/theme.css?dpl=dpl_A')
  assert.equal(
    pin('/engine.wasm?module=1#exports'),
    '/engine.wasm?module=1&dpl=dpl_A#exports'
  )
  assert.equal(pin('./lazy.js?dpl=old'), './lazy.js?dpl=dpl_A')
  assert.equal(pin(pin('./lazy.js')), './lazy.js?dpl=dpl_A')
  assert.equal(pin('/app/engine.wasm', '/app/'), '/app/engine.wasm?dpl=dpl_A')
  assert.equal(pin('/other/engine.wasm', '/app/'), '/other/engine.wasm')
})

test('leaves application text, routes, API calls, and external URLs unchanged', () => {
  for (const value of [
    '',
    ' ',
    '\n',
    '\t',
    '100%',
    '%invalid',
    '\\\\[',
    '@settings(kclVersion = 3.0)\nanswer = 1',
    '/project/123',
    '/api/session',
    '/missing.js',
    '?query=1',
    '#fragment',
    '//cdn.example/engine.wasm',
    'https://cdn.example/engine.wasm',
    'data:application/wasm;base64,AA==',
    'blob:https://example/engine.wasm',
  ])
    assert.equal(pin(value), value)
})

test('does not change non-Vercel builds', () => {
  assert.equal(vercelDeploymentPinning({}), undefined)
  assert.equal(vercelDeploymentPinning({ VERCEL: '0' }), undefined)
})

test('rejects Vercel builds without Skew Protection or a deployment ID', async () => {
  for (const environment of [
    { VERCEL: '1' },
    { VERCEL: '1', VERCEL_DEPLOYMENT_ID: 'dpl_A' },
    { VERCEL: '1', VERCEL_SKEW_PROTECTION_ENABLED: '1' },
  ]) {
    await assert.rejects(
      resolveConfig(
        { configFile: false, plugins: [vercelDeploymentPinning(environment)] },
        'build'
      ),
      /requires Skew Protection/
    )
  }
})
