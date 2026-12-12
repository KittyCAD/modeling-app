import { assert, expect, it } from 'vitest'
import { authorPrompt, parseGuide } from '@src/lib/assemblyInstructions/guide'

const manifest = {
  title: 'Bench assembly',
  assembly: '../../models/test.kcl',
  steps: ['seat.json', '010-inspect.json'],
}
const placement = {
  parts: ['housing', { part: 'pin', from: [0, -24, 0], turn: [0, 0, 90] }],
}
const cut = {
  parts: ['housing', 'pin'],
  section: { normal: [0, 1, 0], offset: -4, parts: ['housing'] },
}
const blocks = [
  { text: 'Align the pin.' },
  { scene: placement },
  { text: 'Check the [pin](../../pin.kcl).' },
  { scene: cut },
]

function sources() {
  return new Map([
    [
      '010-inspect.json',
      JSON.stringify({
        title: 'Inspect',
        blocks: [{ text: 'Check the seat.' }],
      }),
    ],
    ['seat.json', JSON.stringify({ title: 'Seat the pin', blocks })],
    ['unlisted.json', '{'],
    ['guide.json', JSON.stringify(manifest)],
  ])
}

it('uses manifest order, resolves unnumbered step files and preserves the interleaved prose and scenes', () => {
  const files = sources()
  expect(parseGuide(files)).toMatchObject({
    assembly: manifest.assembly,
    steps: [
      {
        file: 'seat.json',
        blocks: [
          blocks[0],
          { scene: { parts: [{ part: 'housing' }, placement.parts[1]] } },
          blocks[2],
          { scene: { section: cut.section } },
        ],
      },
      { file: '010-inspect.json', blocks: [{ text: 'Check the seat.' }] },
    ],
  })
  files.set(
    'guide.json',
    JSON.stringify({ ...manifest, steps: [...manifest.steps].reverse() })
  )
  expect(parseGuide(files)).toMatchObject({
    steps: [{ title: 'Inspect' }, { title: 'Seat the pin' }],
  })
})

it.each([
  ['guide.json', '{', /guide\.json: invalid JSON/],
  ['seat.json', '[]', /seat\.json: expected a JSON object/],
  [
    'guide.json',
    JSON.stringify({ ...manifest, title: '' }),
    /guide\.json: expected a guide title/,
  ],
  [
    'guide.json',
    JSON.stringify({ ...manifest, steps: ['seat.json', 'seat.json'] }),
    /repeated step seat\.json/,
  ],
  [
    'guide.json',
    JSON.stringify({ ...manifest, steps: ['guide.json'] }),
    /sibling JSON/,
  ],
  [
    'guide.json',
    JSON.stringify({ ...manifest, steps: ['../seat.json'] }),
    /sibling JSON/,
  ],
  [
    'guide.json',
    JSON.stringify({ ...manifest, steps: ['missing.json'] }),
    /Missing instruction file: missing\.json/,
  ],
  [
    'guide.json',
    JSON.stringify({ ...manifest, assembly: '/project/main.kcl' }),
    /relative path/,
  ],
  [
    'guide.json',
    JSON.stringify({ ...manifest, assembly: 'https://example.com/main.kcl' }),
    /relative path/,
  ],
  [
    'seat.json',
    JSON.stringify({ title: 'Insert', blocks: {} }),
    /seat\.json: expected an ordered list/,
  ],
])('reports invalid document %s (%s)', (file, value, message) => {
  const files = sources()
  files.set(file, value)
  const result = parseGuide(files)
  assert.instanceOf(result, Error)
  expect(result.message).toMatch(message)
})

it.each([
  { text: 'Move it', scene: placement },
  { scene: 'insert.scene.json' },
  { scene: { parts: ['pin', 'pin'] } },
  { scene: { parts: ['pin'], camera: [0, 0, 0] } },
  { scene: { parts: [{ part: 'pin', from: [1, 2] }] } },
  { scene: { parts: ['pin'], section: cut.section } },
])('locates invalid inline scene or prose in its step', (block) => {
  const files = sources()
  files.set(
    'seat.json',
    JSON.stringify({ title: 'Insert', blocks: [blocks[0], block] })
  )
  const result = parseGuide(files)
  assert.instanceOf(result, Error)
  expect(result.message).toMatch(/^seat\.json block 2:/)
})

it('gives Zookeeper a manifest and step example which the executor can read', () => {
  const prompt = authorPrompt('instructions/bench', manifest.assembly, [
    { id: 'bracket@12,0,0', center: [12, 0, 0], size: [4, 4, 6] },
  ])
  expect(prompt).toContain('instructions/bench/guide.json')
  expect(prompt).toContain('Choose the installation sequence')
  expect(prompt).toContain('bracket@12,0,0')
  const [guide, step] = prompt
    .split('\n\n')
    .filter((line) => line.startsWith('{'))
  expect(
    parseGuide(
      new Map([
        ['guide.json', guide],
        ['seat-pin.json', step],
      ])
    )
  ).toMatchObject({
    assembly: manifest.assembly,
    steps: [
      {
        title: 'Seat the pin',
        blocks: [
          { text: 'Align the pin with the bore.' },
          { scene: { section: { parts: ['base'] } } },
        ],
      },
    ],
  })
})
