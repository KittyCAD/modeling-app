// Browser-only pacing control. No Engine, WebGPU, trace or screenshot calls.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { chromium } from '@playwright/test'
import { installPacingMonitor, pacingOverrides } from './pacing.mjs'

const output = process.argv[2]
const durationMs = Number(process.argv[3] || 18000)
const paint = process.env.PACING_DOM_PAINT === '1'
const pacing = pacingOverrides(process.env)
assert.ok(output && Number.isFinite(durationMs) && durationMs >= 1000)
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN,
  headless: false,
  args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', ...pacing.args],
})
try {
  const page = await browser.newPage({ viewport: { width: 1000, height: 740 } })
  await page.addInitScript(installPacingMonitor)
  await page.goto(
    'data:text/html,<title>DOM pacing control</title><p>DOM pacing control</p>'
  )
  await page.bringToFront()
  await page.evaluate((changePixels) => {
    window.beginPacingSample()
    const tick = (time) => {
      if (changePixels) {
        document.querySelector('p').style.transform =
          `translateX(${time % 100}px)`
      }
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }, paint)
  await page.waitForTimeout(durationMs)
  const sample = await page.evaluate(() => window.endPacingSample())
  await writeFile(
    output,
    JSON.stringify(
      {
        browser: browser.version(),
        paint,
        durationMs,
        disabledPacing: pacing.disabled,
        ...sample,
      },
      null,
      2
    )
  )
} finally {
  await browser.close()
}
