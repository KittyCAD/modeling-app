import { deferOperation } from '@src/lib/commands/operation'
import { isArray } from '@src/lib/utils'
import { readFileSync } from 'node:fs'
import { modelingMachineCommandConfig } from '@src/lib/commandBarConfigs/modelingCommandConfig'
import { modelingStdLibCommandSummary } from '@src/lib/commandBarConfigs/modelingCommandStdLib'
import type { Command } from '@src/lib/commandTypes'
import { commandBehavior } from '@src/lib/composer/registry/commands'
import {
  descriptions,
  draftSteps,
  type Retrieval,
  ranked,
  retrieve,
} from '@src/lib/composer/retrieval'
import encoded from '@src/lib/semanticSearch/model/potion.b64?raw'
import vocabulary from '@src/lib/semanticSearch/model/vocab.txt?raw'
import { potion, unpack } from '@src/lib/semanticSearch/potion'
import { expect, it } from 'vitest'

const queries: Record<string, string[]> = {
  Fillet: [
    'fillet',
    'filet',
    'round off these corners',
    'soften this edge',
    'add a 2 mm edge radius',
  ],
  Extrude: [
    'extrude',
    'extru',
    'push the sketch up',
    'add depth to this drawing',
    'turn this outline into a block',
  ],
  Chamfer: [
    'chamfer',
    'chamfr',
    'put a bevel here',
    'cut the corner at 45 degrees',
    'make a flat angled edge',
  ],
  Shell: [
    'shell',
    'shel',
    'make this hollow',
    'empty the inside of this object',
    'leave only the outer walls',
  ],
  'Boolean Union': [
    'boolean union',
    'union',
    'combine these bodies',
    'fuse the two pieces',
    'join my solids into one',
  ],
  'Boolean Subtract': [
    'boolean subtract',
    'subtrct',
    'remove the overlapping volume',
    'use this part as a cutter',
    'take one solid away from the other',
  ],
  Rotate: [
    'rotate',
    'rotaet',
    'turn this 90 degrees',
    'change the orientation of my part',
    'spin the object',
  ],
  Translate: [
    'translate',
    'translat',
    'shift this solid sideways',
    'move it up 10 mm',
    'reposition this object',
  ],
  Scale: [
    'scale',
    'scle',
    'make it twice as big',
    'shrink the part',
    'increase its size',
  ],
  Appearance: [
    'appearance',
    'appearnce',
    'paint it red',
    'give this a blue finish',
    'change material color',
  ],
  Hole: [
    'hole',
    'hol',
    'bore through this plate',
    'add a screw opening',
    'drill into the part',
  ],
  Revolve: [
    'revolve',
    'revolv',
    'lathe this profile',
    'sweep a sketch around an axis',
    'turn a drawing into a rotational solid',
  ],
  'Mirror 3D': [
    'mirror 3D',
    'miror',
    'flip a copy over the XY plane',
    'create a symmetric counterpart',
    'reflect this solid',
  ],
  'Pattern Circular 3D': [
    'pattern circular 3D',
    'circular pattern',
    'arrange copies in a ring',
    'space instances around a shaft',
    'radial array of bolts',
  ],
  'Pattern Linear 3D': [
    'pattern linear 3D',
    'linear pattern',
    'array along a line',
    'space duplicates evenly in one direction',
    'make a row of copies',
  ],
  Export: [
    'export',
    'exprt',
    'save this as step',
    'download the model',
    'get an STL for the slicer',
  ],
  Clone: [
    'clone',
    'clon',
    'duplicate this object',
    'create an identical body',
    'copy the solid',
  ],
  'Enter sketch': [
    'enter sketch',
    'sketch',
    'start drawing',
    'begin a 2d sketch',
    'draw on a face',
  ],
  Loft: [
    'loft',
    'lofft',
    'connect two profiles',
    'form a transition between sketches',
    'blend between cross sections',
  ],
  Sweep: [
    'sweep',
    'swep',
    'follow a curved path with this profile',
    'run this shape along a line',
    'make a pipe along the selected curve',
  ],
}
const chat = [
  'design a bicycle',
  'what does a fillet do',
  'why did the extrude fail',
  'explain this file',
  'help me make a hinge',
  'write a script for a gear',
  'how thick should my walls be',
  'what is the difference between a chamfer and a fillet',
  'do not delete this face',
  'can you describe the model',
  'make a robot',
  'which material should I use',
  'what is the best printer for this',
  'review my sketch for mistakes',
  'a bracket with four holes',
  'make a skill for tolerances',
  'how do I export',
  'is the part too small',
  'tell me a joke',
  'what is missing here',
]

it('matches the bundled index and previews the declared modeling arguments', async () => {
  const commands: Command[] = []
  for (const name of ['Extrude', 'Fillet'] as const) {
    const config = modelingMachineCommandConfig[name]
    if (!config || isArray(config)) continue
    commands.push({
      name,
      groupId: 'modeling',
      scopes: ['modeling'],
      needsReview: false,
      operation: deferOperation(() => {}),
      examples: config.examples,
      previewArgument: config.previewArgument,
      args: config.args,
    })
  }
  const score = potion(vocabulary, unpack(encoded))
  const docs = commands.map(descriptions)
  const search = { score: async (q: string) => score(q, docs) }
  const result = await retrieve(search, 'round off these corners', docs)
  expect(commands[result[0].hits[0]?.index]?.name).toBe('Fillet')
  const preview = await retrieve(search, 'Extrude 5 mm then Fillet 2 mm', docs)
  expect(
    draftSteps(preview, commands, () => false).map((step) => step.argument)
  ).toEqual([
    { key: 'length', value: '5mm' },
    { key: 'radius', value: '2mm' },
  ])
})

it.runIf(process.env.POTION_BENCH)(
  'measures local command retrieval',
  async () => {
    const commands: Command[] = []
    for (const [name, c] of Object.entries(modelingMachineCommandConfig)) {
      if (
        !c ||
        isArray(c) ||
        c.hideFromSearch ||
        c.hide === 'both' ||
        c.status === 'inactive'
      )
        continue
      commands.push({
        name,
        groupId: 'modeling',
        scopes: ['modeling'],
        needsReview: false,
        operation: deferOperation(() => {}),
        displayName: c.displayName,
        description: c.description ?? modelingStdLibCommandSummary(name),
        examples: c.examples,
      })
    }
    const docs = commands.map(descriptions)
    const labels = commands.map((c) => String(c.displayName || c.name))
    const start = performance.now()
    const score = potion(vocabulary, unpack(encoded))
    const loaded = performance.now()
    score('warmup', docs)
    console.log(
      'catalog',
      commands.length,
      'decode ms',
      loaded - start,
      'first score ms',
      performance.now() - loaded
    )
    const fuzzy = commandBehavior(commands, () => undefined)
    let suggestions: Retrieval = []
    const combined = commandBehavior(
      commands,
      () => undefined,
      () => suggestions
    )
    const plain = commands.map((c) =>
      descriptions({ ...c, examples: undefined })
    )
    const methods: Record<
      string,
      (text: string) => string[] | Promise<string[]>
    > = {
      Combined: async (text) => {
        suggestions = await retrieve(
          { score: async (q, d) => score(q, d) },
          text,
          docs
        )
        return combined.actions!({
          text,
          surface: 'palette',
          insert: () => {},
        }).map((a) => a.label)
      },
      Fuse: (text) =>
        fuzzy.actions!({ text, surface: 'palette', insert: () => {} }).map(
          (a) => a.label
        ),
      Potion: (text) => ranked(score(text, docs)).map((h) => labels[h.index]),
      noExamples: (text) =>
        ranked(score(text, plain)).map((h) => labels[h.index]),
    }
    if (process.env.POTION_FP32) {
      const file = readFileSync(process.env.POTION_FP32)
      const full = potion(
        vocabulary,
        new Float32Array(
          file.buffer,
          file.byteOffset + 8 + Number(file.readBigUInt64LE())
        )
      )
      methods.FP32 = (text) =>
        ranked(full(text, docs)).map((h) => labels[h.index])
    }
    const cases = Object.entries(queries).flatMap(([name, texts]) => {
      const target = labels[commands.findIndex((c) => c.name === name)]
      expect(target, name).toBeDefined()
      return texts.map((text, i) => ({
        text,
        target,
        kind: i === 0 ? 'exact' : i === 1 ? 'short' : 'natural',
      }))
    })
    for (const [name, fn] of Object.entries(methods)) {
      const times: number[] = []
      await fn('warmup')
      const result: { rank: number; kind: string }[] = []
      for (const { text, target, kind } of cases) {
        const t = performance.now()
        const list = await fn(text)
        times.push(performance.now() - t)
        result.push({ rank: list.indexOf(target) + 1, kind })
      }
      let chatMatches = 0
      for (const text of chat) if ((await fn(text)).length) chatMatches++
      times.sort((a, b) => a - b)
      console.log(
        name,
        ...['exact', 'short', 'natural'].map((kind) =>
          [1, 3]
            .map(
              (k) =>
                result.filter(
                  (r) => r.kind === kind && r.rank > 0 && r.rank <= k
                ).length
            )
            .join(' | ')
        ),
        'chat',
        chatMatches,
        'ms',
        times[50].toFixed(3),
        times[95].toFixed(3)
      )
    }
  }
)
