import type { Page } from '@playwright/test'
import { build } from 'esbuild'

export const browserTestUtilsPath = '/__playwright_test_utils__.js'

let bundledUtilsPromise: Promise<string> | undefined

async function getBundledBrowserTestUtils(): Promise<string> {
  bundledUtilsPromise ??= build({
    entryPoints: ['e2e/playwright/lib/browserTestUtils.ts'],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    tsconfig: 'tsconfig.json',
    write: false,
  }).then((result) => result.outputFiles[0].text)

  return bundledUtilsPromise
}

export async function serveBrowserTestUtils(page: Page) {
  const body = await getBundledBrowserTestUtils()
  await page.route(`**${browserTestUtilsPath}`, (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body,
    })
  )
}
