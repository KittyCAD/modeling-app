import { installVercelProtectionBypass } from '@e2e/playwright/lib/appSetup'
import { expect, test } from '@playwright/test'
import model from '../../local-modeling-model.json'

test('Mini model Vercel route preserves byte ranges @web', async ({
  context,
  page,
}) => {
  test.skip(!process.env.VERCEL_BASE_URL, 'Requires a deployed Vercel preview')

  await installVercelProtectionBypass(context)
  const home = await page.goto('/')
  expect(home?.ok()).toBe(true)

  const path = `/mini-models/${model.sha256}/${model.filename}`
  const result = await page.evaluate(async (url) => {
    const response = await fetch(url, {
      headers: { Range: 'bytes=0-3' },
    })
    return {
      status: response.status,
      contentRange: response.headers.get('content-range'),
      contentLength: response.headers.get('content-length'),
      etag: response.headers.get('etag'),
      magic: new TextDecoder().decode(await response.arrayBuffer()),
    }
  }, path)

  expect(result.status).toBe(206)
  expect(result.contentRange).toBe(`bytes 0-3/${model.sizeBytes}`)
  expect(result.contentLength).toBe('4')
  expect(result.etag).toBeTruthy()
  expect(result.etag).not.toMatch(/^W\//)
  expect(result.magic).toBe('GGUF')
})
