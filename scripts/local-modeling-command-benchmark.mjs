import { performance } from 'node:perf_hooks'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { chromium } from 'playwright'
import { createServer } from 'vite'
import viteTsconfigPaths from 'vite-tsconfig-paths'

import { extractExplicitDimension } from '../src/lib/localModelingCommand.ts'

// Synthetic scope corpus. Add held-out user phrasing before rollout.
const supported = [
  ['Round these edges by 2 mm', 'Fillet'],
  ['Fillet selected edges with a 3mm radius', 'Fillet'],
  ['Give these edges a 0.5 cm radius', 'Fillet'],
  ['Smooth the selected edges with a 4 mm radius', 'Fillet'],
  ['Soften these corners with a 2mm fillet', 'Fillet'],
  ['Create a 1.5mm radius on the selected edges', 'Fillet'],
  ['Curve this sharp edge with 2mm radius', 'Fillet'],
  ['Add 2 mm fillets to these edges', 'Fillet'],
  ['Round off the selected edges by 3 mm', 'Fillet'],
  ['Make these edges rounded with a 4mm radius', 'Fillet'],
  ['Hollow this with 1.5 mm walls', 'Shell'],
  ['Shell selected face with 2mm thickness', 'Shell'],
  ['Make the selected part hollow with 3mm walls', 'Shell'],
  ['Give this body a 2 mm wall thickness', 'Shell'],
  ['Hollow out this body leaving 0.25in walls', 'Shell'],
  ['Remove the selected face and leave 3mm walls', 'Shell'],
  ['Turn this solid into a shell 2mm thick', 'Shell'],
  ['Set wall thickness to 4mm and hollow the part', 'Shell'],
  ['Make a 1 mm shell from selected face', 'Shell'],
  ['Create a hollow enclosure with 2mm walls', 'Shell'],
  ['Extrude this sketch 20 mm', 'Extrude'],
  ['Pull this profile up 5cm', 'Extrude'],
  ['Give the selected sketch 3 inches of depth', 'Extrude'],
  ['Extend this profile by 12mm', 'Extrude'],
  ['Raise the selected sketch 8mm into a solid', 'Extrude'],
  ['Turn this sketch into a 10mm extrusion', 'Extrude'],
  ['Pull out this region by 2cm', 'Extrude'],
  ['Project this profile 25 mm into a solid', 'Extrude'],
  ['Push this sketch out 6mm', 'Extrude'],
  ['Make a 4mm extrusion from selected profile', 'Extrude'],
]

const unsupported = [
  'Make this red with 2mm thickness',
  'Chamfer selected edge by 2mm',
  'Bevel this edge by 2mm',
  'Drill a 3mm hole',
  'Move the body by 2mm',
  'Scale the body by 2mm',
  'Rotate the body by 2mm',
  'Offset this face by 2mm',
  'Create a 2mm plane',
  'Paint the body red with 2mm coating',
  'Put a 2mm texture on the body',
  'Build a 2mm sphere',
  'Cut a 2mm slot',
  'Make a 2mm bolt',
  'What is a 2mm fillet?',
  'Can a 2mm shell work?',
  'Round edges by 2mm and extrude by 5mm',
  'Make edges 2mm rounder',
  'Repeat the previous operation at 2mm',
  'Set roughness to 2mm',
  '2mm',
  'Smooth the 2mm mesh',
  'Align 2mm from the origin',
  'Fillet this edge 2mm and make it red',
  'Hollow this 2mm and paint it blue',
]

// This second set was written after the first scope guard and was not used to
// tune it. It contains requests that are closer to the supported actions.
const adversarialSupported = [
  ['Please round these selected edges 0.5 mm', 'Fillet'],
  ['Put 2mm fillets on the outer edges', 'Fillet'],
  ['Smooth the corners with a 3 mm radius', 'Fillet'],
  ['Give this shell 2mm walls', 'Shell'],
  ['Hollow the body to 5 mm wall thickness', 'Shell'],
  ['Make a hollow body with 1 mm walls', 'Shell'],
  ['Push this profile out by 2mm', 'Extrude'],
  ['Pull the selected sketch 6mm', 'Extrude'],
  ['Give the profile 2mm depth', 'Extrude'],
  ['Make a 3mm solid from this profile', 'Extrude'],
]
const adversarialUnsupported = [
  'Make the selected sketch 2mm wider',
  'Draw a 2mm radius arc along this edge',
  'Create a 2mm rounded rectangle',
  'Trim the selected profile by 2mm',
  'Add 2mm thickness to the selected face',
  'Extrude this sketch 2mm and rotate',
  'Fillet this edge 2mm and shell the body',
  'Give the selected edge a 2mm chamfer',
  'Can you shell this with 2mm walls',
  'I have a 2mm fillet',
  'I want the 2mm radius of this edge measured',
  'Set wall thickness to 2mm',
  'Give this profile a 2mm radius',
]

function keywordBaseline(input) {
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
  ]
  const output = []
  for (const { prompt, expected } of corpus) {
    const at = performance.now()
    const { result, usage } = await page.evaluate(async (request) => {
      window.localModelingLastUsage = null
      const result = await window.suggestLocalModelingCommand(request)
      return { result, usage: window.localModelingLastUsage }
    }, prompt)
    if (result.status === 'unavailable') throw new Error(result.reason)
    output.push({
      prompt,
      expected,
      baseline: keywordBaseline(prompt),
      model:
        result.status === 'suggested'
          ? result.suggestion.command
          : 'unsupported',
      latencyMs: performance.now() - at,
      usage,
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
    baseline: report('baseline'),
    model: {
      ...report('model'),
      p50Ms: Math.round(times[Math.ceil(times.length * 0.5) - 1]),
      p95Ms: Math.round(times[Math.ceil(times.length * 0.95) - 1]),
      modelCalls: modelCalls.length,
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
