// Browser-only pacing control. No Engine, WebGPU, trace or screenshot calls.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { chromium } from '@playwright/test'
import { openDesktopTiming } from './desktop-timing.mjs'
import { installPacingMonitor, pacingOverrides } from './pacing.mjs'

const output = process.argv[2]
const durationMs = Number(process.argv[3] || 18000)
const paint = process.env.PACING_DOM_PAINT === '1'
const pacing = pacingOverrides(process.env)
assert.ok(output && Number.isFinite(durationMs) && durationMs >= 1000)
const electronBin = process.env.ZDS_TIMING_ELECTRON
const viewport = { width: 1000, height: 740 }
assert(!electronBin || pacing.args.length === 0)
const desktop = electronBin
  ? await openDesktopTiming({
      executablePath: electronBin,
      app: new URL(process.env.ZDS_URL ?? 'http://127.0.0.1:15260'),
      engine: new URL('ws://127.0.0.1:18144/ws/modeling/commands'),
      files: {},
      settings: '',
      viewport,
      wait: 20_000,
    })
  : null
const browser = desktop
  ? null
  : await chromium.launch({
      executablePath: process.env.CHROME_BIN,
      headless: false,
      args: [
        '--enable-unsafe-webgpu',
        '--ignore-gpu-blocklist',
        ...pacing.args,
      ],
    })
try {
  const page = desktop?.page ?? (await browser.newPage({ viewport }))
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
        browser: desktop?.version.chrome ?? browser.version(),
        electron: desktop?.version.electron ?? null,
        graphics: await desktop?.graphics(),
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
  await desktop?.close()
  await browser?.close()
}
