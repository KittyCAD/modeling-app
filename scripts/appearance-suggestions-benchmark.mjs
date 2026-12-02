import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { performance } from 'node:perf_hooks'

import {
  suggestAppearance as baseline,
  suggestAppearanceWithModel,
} from '../src/lib/appearanceSuggestions.ts'
import {
  ColorModel,
  labToRgb,
  parseMetadata,
  toHex,
} from '../src/lib/thirdParty/gpuColor/runtime.ts'

// A fixed, synthetic scope corpus. Human acceptability ratings are required
// before using this to decide whether to ship a model.
const colors = [
  'black',
  'white',
  'gray',
  'red',
  'blue',
  'navy',
  'green',
  'yellow',
  'orange',
  'purple',
]
const finishes = ['matte', 'glossy', 'satin']
const materials = ['plastic', 'metal']
const canonical = colors.flatMap((color, colorIndex) =>
  finishes.flatMap((finish, finishIndex) =>
    materials.map((material, materialIndex) => {
      const phrase = `${finish} ${color} ${material}`
      switch ((colorIndex + finishIndex + materialIndex) % 4) {
        case 0:
          return phrase
        case 1:
          return `make this ${phrase}`
        case 2:
          return `${color} ${material} with a ${finish} finish`
        default:
          return `give it a ${phrase} appearance`
      }
    })
  )
)

const natural = [
  'charcoal black matte plastic',
  'soft charcoal plastic',
  'deep navy painted finish',
  'midnight blue glossy paint',
  'cobalt blue satin enamel',
  'sky blue plastic',
  'forest green matte paint',
  'olive green satin plastic',
  'mint green glossy plastic',
  'burgundy red ceramic',
  'crimson red paint',
  'scarlet glossy plastic',
  'cream white ceramic',
  'ivory white enamel',
  'off white matte plastic',
  'warm gray plastic',
  'cool gray satin paint',
  'gunmetal gray metal',
  'pearl white gloss paint',
  'matte graphite metal',
  'burnished copper',
  'bronze metal',
  'polished titanium',
  'anodized blue aluminum',
  'powder coated red steel',
  'satin stainless steel',
  'mirror polished chrome',
  'rose gold metal',
  'pale yellow plastic',
  'sunflower yellow enamel',
  'terra cotta ceramic',
  'sand colored matte ceramic',
  'warm beige paint',
  'taupe satin plastic',
  'teal blue enamel',
  'turquoise glossy plastic',
  'lavender purple paint',
  'deep plum ceramic',
  'coral pink paint',
  'salmon pink plastic',
]

const unsupported = [
  'matte plastic',
  'glossy metal',
  'make it darker',
  'make it lighter',
  'more blue than before',
  'less rough',
  'keep the current color',
  'use the previous finish',
  'transparent red glass',
  'translucent blue',
  'clear plastic',
  'frosted glass',
  'brushed aluminum',
  'brushed steel',
  'wood grain brown',
  'oak texture',
  'walnut veneer',
  'striped red plastic',
  'blue to red gradient',
  'speckled gray paint',
  'marble white',
  'carbon fiber black',
  'leather brown',
  'woven fabric red',
  'rusted steel',
  'weathered copper',
  'scratched gold',
  'glowing blue',
  'emissive green',
  'mirror texture',
  'add a texture',
  'round this edge',
  'fillet the edge',
  'bevel the corners',
  'make the hole bigger',
  'change shape to sphere',
  'matte glossy black',
  'satin polished red',
  'black white plastic',
  'red blue metal',
  'gold plastic',
  'copper ceramic',
  'red metal ceramic',
  'blue paint steel',
  '#12abzz paint',
  'red / blue',
  'green 50 percent opacity',
  'black with alpha',
  'matte black and glossy white',
  'warm red paint with wood grain',
]

const supported = [...canonical, ...natural]
if (supported.length !== 100 || unsupported.length !== 50) {
  throw new Error('Expected 100 in-scope and 50 out-of-scope prompts')
}

const prompts = [
  ...supported.map((prompt) => ({ prompt, scope: 'supported' })),
  ...unsupported.map((prompt) => ({ prompt, scope: 'unsupported' })),
]

function csv(value) {
  return `"${String(value ?? '').replaceAll('"', '""')}"`
}

function summary(result) {
  if (result.status !== 'suggested') return ''
  const { color, metalness, roughness, opacity } = result.suggestion
  return `${color}; metalness=${metalness}; roughness=${roughness}; opacity=${opacity}`
}

async function evaluate(suggest) {
  for (const { prompt } of prompts.slice(0, 20)) await suggest(prompt)
  const outputs = []
  const times = []
  for (const { prompt } of prompts) {
    const start = performance.now()
    const result = await suggest(prompt)
    times.push(performance.now() - start)
    if (result?.status !== 'unsupported' && result?.status !== 'suggested') {
      throw new Error(`Invalid suggestion status for ${prompt}`)
    }
    if (result.status === 'suggested') {
      const { color, metalness, roughness, opacity } = result.suggestion ?? {}
      if (
        !/^#[0-9a-fA-F]{6}$/.test(color) ||
        ![metalness, roughness].every(
          (value) => Number.isFinite(value) && value >= 0 && value <= 100
        ) ||
        opacity !== 100
      ) {
        throw new Error(`Invalid appearance values for ${prompt}`)
      }
    }
    outputs.push(result)
  }
  times.sort((a, b) => a - b)
  return {
    outputs,
    metrics: {
      supportedSuggested: outputs
        .slice(0, 100)
        .filter((result) => result.status === 'suggested').length,
      unsupportedSuggested: outputs
        .slice(100)
        .filter((result) => result.status === 'suggested').length,
      p95WarmMs: Number(times[Math.ceil(times.length * 0.95) - 1].toFixed(3)),
    },
  }
}

const args = process.argv.slice(2)
const option = (name) => {
  const index = args.indexOf(name)
  return index < 0 ? undefined : args[index + 1]
}
const ratingsPath = option('--ratings-out')
const baselineResult = await evaluate(baseline)
if (
  baselineResult.metrics.supportedSuggested < 60 ||
  baselineResult.metrics.unsupportedSuggested > 0
) {
  throw new Error('Local matcher regressed on the benchmark corpus')
}
const modelDirectory = new URL(
  '../src/lib/thirdParty/gpuColor/',
  import.meta.url
)
const metadata = parseMetadata(
  JSON.parse(await readFile(new URL('model.json', modelDirectory), 'utf8'))
)
const bytes = await readFile(new URL('model.bin', modelDirectory))
const model = new ColorModel(
  metadata,
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
)
const modelResult = await evaluate((prompt) =>
  suggestAppearanceWithModel(prompt, (phrase) =>
    toHex(labToRgb(model.predict(phrase)))
  )
)

if (ratingsPath) {
  const rows = [
    [
      'prompt',
      'scope',
      'baseline_suggestion',
      'model_suggestion',
      'baseline_acceptable',
      'model_acceptable',
    ],
    ...prompts.map(({ prompt, scope }, index) => [
      prompt,
      scope,
      summary(baselineResult.outputs[index]),
      summary(modelResult.outputs[index]),
      '',
      '',
    ]),
  ]
  await writeFile(
    resolve(ratingsPath),
    rows.map((row) => row.map(csv).join(',')).join('\n') + '\n'
  )
}

console.log(
  JSON.stringify(
    {
      corpus: { supported: 100, unsupported: 50, kind: 'synthetic' },
      baseline: baselineResult.metrics,
      model: modelResult.metrics,
    },
    null,
    2
  )
)
