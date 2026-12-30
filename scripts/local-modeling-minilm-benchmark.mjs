import { chromium } from '@playwright/test'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import viteTsconfigPaths from 'vite-tsconfig-paths'

import {
  adversarialSupported,
  adversarialUnsupported,
  supported,
  unsupported,
} from './local-modeling-command-corpus.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const server = await createServer({
  configFile: false,
  root,
  plugins: [viteTsconfigPaths()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    watch: { ignored: ['**/build/**', '**/.vite/**'] },
  },
})

function percentile(values, fraction) {
  if (!values.length) return null
  const sorted = values.toSorted((a, b) => a - b)
  return Math.round(sorted[Math.ceil(sorted.length * fraction) - 1])
}

async function evaluate(page, positives, negatives) {
  const rows = []
  for (const [prompt, expectedCommand, expectedValue] of positives) {
    const row = await page.evaluate(async (input) => {
      const start = performance.now()
      const result = await window.suggestLocalModelingCommand(input)
      return { result, elapsedMs: performance.now() - start }
    }, prompt)
    rows.push({ prompt, expectedCommand, expectedValue, ...row })
  }
  for (const prompt of negatives) {
    const row = await page.evaluate(async (input) => {
      const start = performance.now()
      const result = await window.suggestLocalModelingCommand(input)
      return { result, elapsedMs: performance.now() - start }
    }, prompt)
    rows.push({ prompt, expectedCommand: 'unsupported', ...row })
  }
  const positivesResult = rows.filter(
    (row) => row.expectedCommand !== 'unsupported'
  )
  const failures = rows.filter(
    (row) =>
      (row.expectedCommand === 'unsupported' &&
        row.result.status !== 'unsupported') ||
      (row.expectedCommand !== 'unsupported' &&
        (row.result.status !== 'suggested' ||
          row.result.suggestion.command !== row.expectedCommand ||
          row.result.suggestion.expression !== row.expectedValue))
  )
  return {
    supportedCorrect: positivesResult.length - failures.filter(
      (row) => row.expectedCommand !== 'unsupported'
    ).length,
    supportedTotal: positivesResult.length,
    unsupportedCorrect: negatives.length - failures.filter(
      (row) => row.expectedCommand === 'unsupported'
    ).length,
    unsupportedTotal: negatives.length,
    warmP50Ms: percentile(positivesResult.map((row) => row.elapsedMs), 0.5),
    warmP95Ms: percentile(positivesResult.map((row) => row.elapsedMs), 0.95),
    failures,
  }
}

async function catalogBaseline(page, positives, negatives) {
  const cases = [
    ...positives.map(([prompt, command]) => [prompt, command]),
    ...negatives.map((prompt) => [prompt, 'unsupported']),
  ]
  return page.evaluate((items) => {
    const start = performance.now()
    const correct = items.filter(
      ([prompt, command]) => window.catalogCommand(prompt) === command
    ).length
    return { correct, total: items.length, elapsedMs: performance.now() - start }
  }, cases)
}

let browser
try {
  await server.listen()
  const address = server.httpServer.address()
  if (!address || typeof address === 'string')
    throw new Error('Benchmark server has no port')
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  })
  const context = await browser.newContext()
  const page = await context.newPage()
  const modelHosts = new Set()
  page.on('request', (request) => {
    const host = new URL(request.url()).hostname
    if (host === 'huggingface.co' || host.endsWith('.huggingface.co'))
      modelHosts.add(host)
  })
  page.setDefaultTimeout(180_000)
  page.on('pageerror', (error) => console.error('Browser error:', error))
  await page.goto(
    `http://127.0.0.1:${address.port}/scripts/local-modeling-minilm-benchmark.html`
  )
  await page.waitForFunction(() => !!window.preloadMiniLM)
  const coldStart = Date.now()
  await page.evaluate(() => window.preloadMiniLM())
  const coldLoadMs = Date.now() - coldStart
  console.log(
    JSON.stringify(
      {
        coldLoadMs,
        modelHosts: [...modelHosts],
        catalogBaseline: {
          development: await catalogBaseline(page, supported, unsupported),
          heldOut: await catalogBaseline(
            page,
            adversarialSupported,
            adversarialUnsupported
          ),
        },
        development: await evaluate(page, supported, unsupported),
        heldOut: await evaluate(
          page,
          adversarialSupported,
          adversarialUnsupported
        ),
      },
      null,
      2
    )
  )
  await context.close()
} finally {
  await browser?.close()
  await server.close()
}
