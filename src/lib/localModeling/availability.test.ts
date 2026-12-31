import { afterEach, expect, test, vi } from 'vitest'
import { localMiniEnabled } from '@src/lib/localModeling/availability'

afterEach(() => vi.unstubAllEnvs())

test('keeps installed production Mini off until explicitly enabled', () => {
  vi.stubEnv('MODE', 'production')
  expect(localMiniEnabled(true)).toBe(false)
  vi.stubEnv('VITE_LOCAL_MINI_ENABLED', 'true')
  expect(localMiniEnabled(true)).toBe(true)
  vi.stubEnv('VITE_LOCAL_MINI_ENABLED', 'false')
  expect(localMiniEnabled(true)).toBe(false)
})

test('allows preview testing but supports an explicit kill switch', () => {
  vi.stubEnv('VERCEL_ENV', 'preview')
  expect(localMiniEnabled(false)).toBe(true)
  vi.stubEnv('VITE_LOCAL_MINI_ENABLED', 'false')
  expect(localMiniEnabled(false)).toBe(false)
})

test('requires both an opt-in and a same-origin route in production web', () => {
  vi.stubEnv('VERCEL_ENV', 'production')
  vi.stubEnv('VITE_LOCAL_MINI_ENABLED', 'true')
  expect(localMiniEnabled(false)).toBe(false)
  vi.stubEnv('VITE_LOCAL_MODEL_ASSET_PATH', '/mini-models')
  expect(localMiniEnabled(false)).toBe(true)
})
