import { performance } from 'node:perf_hooks'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { chromium } from 'playwright'
import { createServer } from 'vite'
import viteTsconfigPaths from 'vite-tsconfig-paths'

import {
  supported,
  unsupported,
  adversarialSupported,
  adversarialUnsupported,
} from './local-modeling-command-corpus.mjs'

let extractExplicitColor
let extractExplicitDimension

function legacyFourCommandBaseline(input) {
  if (
    extractExplicitColor(input) &&
    /\b(color|colour|paint|make|set|change|turn)\b/i.test(input)
  )
    return 'Appearance'
  if (!extractExplicitDimension(input)) return 'unsupported'
  if (/\b(fillet|round)\b/i.test(input)) return 'Fillet'
  if (/\b(shell|hollow)\b/i.test(input)) return 'Shell'
  if (/\bextrude\b/i.test(input)) return 'Extrude'
  return 'unsupported'
}

async function evaluate(page, supportedPrompts, unsupportedPrompts) {
  const corpus = [
    ...supportedPrompts.map(([prompt, expected]) => ({ prompt, expected })),
    ...unsupportedPrompts.map((prompt) => ({
      prompt,
      expected: 'unsupported',
    })),
  ].filter(
    ({ prompt }) =>
      !process.env.MINI_BENCH_FILTER ||
      new RegExp(process.env.MINI_BENCH_FILTER, 'i').test(prompt)
  )
  const output = []
  for (const { prompt, expected } of corpus) {
    const at = performance.now()
    const { result, usage, inferenceCalls, responses } = await page.evaluate(
      async (request) => {
        window.localModelingUsages = []
        window.localModelingResponses = []
        const result = await window.suggestLocalModelingCommand(request)
        const usages = window.localModelingUsages
        return {
          result,
          usage: usages.length
            ? {
                prompt_tokens: usages.reduce(
                  (sum, item) => sum + item.prompt_tokens,
                  0
                ),
                completion_tokens: usages.reduce(
                  (sum, item) => sum + item.completion_tokens,
                  0
                ),
              }
            : null,
          inferenceCalls: usages.length,
          responses: window.localModelingResponses,
        }
      },
      prompt
    )
    if (result.status === 'unavailable') throw new Error(result.reason)
    output.push({
      prompt,
      expected,
      legacyBaseline: legacyFourCommandBaseline(prompt),
      model:
        result.status === 'suggested'
          ? result.suggestion.command
          : 'unsupported',
      latencyMs: performance.now() - at,
      usage,
      inferenceCalls,
      responses,
    })
  }
  const report = (key) => ({
    exact: output.filter((row) => row[key] === row.expected).length,
    supportedCorrect: output.filter(
      (row) => row.expected !== 'unsupported' && row[key] === row.expected
    ).length,
    unsupportedFalseSuggestions: output.filter(
      (row) => row.expected === 'unsupported' && row[key] !== 'unsupported'
    ).length,
  })
  const times = output.map((row) => row.latencyMs).sort((a, b) => a - b)
  const modelCalls = output.filter((row) => row.usage)
  const percentile = (values, fraction) => {
    if (values.length === 0) return null
    const sorted = values.toSorted((a, b) => a - b)
    return sorted[Math.ceil(sorted.length * fraction) - 1]
  }
  return {
    corpus: {
      supported: supportedPrompts.length,
      unsupported: unsupportedPrompts.length,
    },
    legacyFourCommandBaseline: report('legacyBaseline'),
    model: {
      ...report('model'),
      p50Ms: Math.round(times[Math.ceil(times.length * 0.5) - 1]),
      p95Ms: Math.round(times[Math.ceil(times.length * 0.95) - 1]),
      inferenceRequests: modelCalls.length,
      inferenceCalls: modelCalls.reduce(
        (sum, row) => sum + row.inferenceCalls,
        0
      ),
      modelCallP50Ms: Math.round(
        percentile(
          modelCalls.map((row) => row.latencyMs),
          0.5
        )
      ),
      modelCallP95Ms: Math.round(
        percentile(
          modelCalls.map((row) => row.latencyMs),
          0.95
        )
      ),
      promptTokensP50: percentile(
        modelCalls.map((row) => row.usage.prompt_tokens),
        0.5
      ),
      completionTokensP50: percentile(
        modelCalls.map((row) => row.usage.completion_tokens),
        0.5
      ),
    },
    errors: output.filter((row) => row.model !== row.expected),
  }
}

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
let context
try {
  await server.listen()
  ;({ extractExplicitColor, extractExplicitDimension } =
    await server.ssrLoadModule('/src/lib/localModeling/command.ts'))
  const address = server.httpServer.address()
  if (!address || typeof address === 'string')
    throw new Error('Benchmark server has no port')
  context = await chromium.launchPersistentContext(
    path.join(root, 'node_modules/.cache/local-modeling-benchmark'),
    {
      headless: true,
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    }
  )
  const page = await context.newPage()
  page.setDefaultTimeout(600_000)
  await page.goto(
    `http://127.0.0.1:${address.port}/scripts/local-modeling-command-benchmark.html`
  )
  await page.waitForFunction(() => !!window.suggestLocalModelingCommand)
  console.log(
    'Preparing the on-device model (the first run downloads 398 MB)...'
  )
  const progressTimer = setInterval(async () => {
    const status = await page
      .locator('#model-status')
      .textContent()
      .catch(() => '')
    if (status) console.log(status)
  }, 30_000)
  try {
    await page.evaluate(
      (request) => window.suggestLocalModelingCommand(request),
      supported[0][0]
    )
    console.log(
      JSON.stringify(
        {
          development: await evaluate(page, supported, unsupported),
          adversarial: await evaluate(
            page,
            adversarialSupported,
            adversarialUnsupported
          ),
        },
        null,
        2
      )
    )
  } finally {
    clearInterval(progressTimer)
  }
} finally {
  await context?.close()
  await server.close()
}
