import { installVercelProtectionBypass } from '@e2e/playwright/lib/appSetup'
import { expect, test } from '@playwright/test'

test('3DM reader initializes in a worker without unsafe-eval @web @browsers', async ({
  context,
  page,
}) => {
  await installVercelProtectionBypass(context)
  // A real response sets the bypass cookie before the worker loads its imports.
  const asset = await page.goto('/preview-rhino/THIRD-PARTY-NOTICES.txt')
  expect(asset?.ok(), '3DM reader assets must be accessible').toBe(true)

  await page.route('**/preview-test.html', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<html></html>' })
  )
  await page.route('**/preview-test.js', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      headers: {
        'Content-Security-Policy': "script-src 'self' 'wasm-unsafe-eval'",
      },
      body: `import initialize from '/preview-rhino/reader.mjs'
    initialize().then(() => postMessage('ready'), error => postMessage(String(error)))`,
    })
  )
  await page.goto('/preview-test.html')
  const result = await page.evaluate(
    () =>
      new Promise<string>((resolve, reject) => {
        const worker = new Worker('/preview-test.js', { type: 'module' })
        worker.onmessage = (e) => resolve(e.data)
        worker.onerror = (e) => reject(new Error(e.message))
      })
  )
  expect(result).toBe('ready')
})
