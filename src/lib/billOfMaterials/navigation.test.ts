import type { ArtifactGraph } from '@src/lang/wasm'
import type { KclValueView } from '@rust/kcl-lib/bindings/KclValueView'
import {
  matchBodies,
  rowReferences,
  rowIsSelected,
  selectableBodies,
} from '@src/lib/billOfMaterials/navigation'
import { expect, it } from 'vitest'

function solid(id: string): Extract<KclValueView, { type: 'Solid' }> {
  return {
    type: 'Solid',
    value: {
      type: 'Solid',
      id,
      originalId: id,
      topologyId: id,
      artifactId: 'body-' + id,
      units: 'mm',
      sketch: { creatorType: 'procedural' },
      value: [],
      startCapId: null,
      endCapId: null,
      sectional: false,
    },
  }
}

const live = new Set(['body-a', 'body-b', 'body-c'])

function bindings(...names: string[]) {
  return names.map((name) => ({ name, count: 1 }))
}

const pair = {
  details: undefined,
  file: 'hardware.kcl',
  name: 'bolt',
  quantity: 2,
  bindings: [...bindings('first', 'second'), { name: 'both', count: 2 }],
}
const single = {
  details: undefined,
  file: 'hardware.kcl',
  name: 'nut',
  quantity: 1,
  bindings: bindings('nut'),
}

it('matches only complete sets, deduplicating aliases and keeping named exports separate', () => {
  const first = solid('a')
  const second = solid('b')
  const { matches: result } = matchBodies(
    { parts: [pair, single], total: 3 },
    {
      first,
      second,
      both: { type: 'HomArray', value: [first, second] },
      nut: solid('c'),
    },
    live
  )
  expect([...result.get(pair)!.keys()]).toEqual(['body-a', 'body-b'])
  expect([...result.get(single)!.keys()]).toEqual(['body-c'])
})

it('withholds partial and ambiguous selections', () => {
  const first = solid('a')
  expect(
    matchBodies({ parts: [pair], total: 2 }, { first }, live).matches.size
  ).toBe(0)
  const source = { parts: [pair, single], total: 3 }
  const { matches, report } = matchBodies(
    source,
    { first, second: solid('b'), nut: first },
    live
  )
  expect(matches.size).toBe(0)
  expect(report).toMatchObject({
    parts: [{ quantity: null }, { quantity: null }],
    total: null,
  })
  expect(source.total).toBe(3)
  expect(
    matchBodies(
      { parts: [{ ...single, quantity: null }], total: null },
      { nut: first },
      live
    ).matches.size
  ).toBe(0)
})

it('withholds both rows for two sweeps merged into one engine body', () => {
  const first = solid('a')
  const nut = solid('b')
  const source = {
    parts: [{ ...pair, quantity: 1, bindings: bindings('first') }, single],
    total: 2,
  }
  expect(matchBodies(source, { first, nut }, live).matches.size).toBe(2)
  nut.value.id = first.value.id
  const { matches, report } = matchBodies(source, { first, nut }, live)
  expect(matches.size).toBe(0)
  expect(report).toMatchObject({
    parts: [{ quantity: null }, { quantity: null }],
    total: null,
  })
})

it('does not highlight a module from copies alone', () => {
  const imported = { ...pair, bindings: bindings('pin', 'copy') }
  const { matches } = matchBodies(
    { parts: [imported], total: 2 },
    {
      __mod_pin: { type: 'Module', value: 1 },
      copy: { type: 'HomArray', value: [solid('a'), solid('b')] },
    },
    live
  )
  expect(matches.size).toBe(0)
})

it('drops consumed solids and follows a single live replacement', () => {
  const cut = { ...single, bindings: bindings('nut', 'result') }
  const source = { parts: [cut], total: 1 }
  const nut = solid('consumed')
  expect(matchBodies(source, { nut }, live).matches.size).toBe(0)
  expect([
    ...matchBodies(source, { nut, result: solid('a') }, live)
      .matches.get(cut)!
      .keys(),
  ]).toEqual(['body-a'])
})

it('does not export an exact quantity for a split cut and its mirror', () => {
  const part = { ...pair, bindings: bindings('sheet', 'cut', 'mirror') }
  const source = { parts: [part], total: 2 }
  const sheet = solid('consumed')
  const cut = solid('a')
  const mirror = solid('b')
  expect(matchBodies(source, { sheet, cut, mirror }, live).report.total).toBe(2)
  const split = matchBodies(
    source,
    {
      sheet,
      cut: { type: 'HomArray', value: [cut, solid('c')] },
      mirror: { type: 'HomArray', value: [mirror, solid('d')] },
    },
    new Set([...live, 'body-d'])
  )
  const piped = matchBodies(
    { parts: [{ ...part, bindings: bindings('sheet', 'mirror') }], total: 2 },
    { sheet, mirror: { type: 'HomArray', value: [mirror, solid('c')] } },
    live
  )
  const moduleCut = matchBodies(
    {
      parts: [{ ...part, bindings: [], cutResults: bindings('mirror') }],
      total: 2,
    },
    { mirror: { type: 'HomArray', value: [mirror, solid('c')] } },
    live
  )
  const grouped = matchBodies(
    { parts: [{ ...part, bindings: bindings('sheet', 'mirror') }], total: 2 },
    {
      sheet,
      mirror: {
        type: 'HomArray',
        value: [{ type: 'HomArray', value: [mirror, solid('c')] }],
      },
    },
    live
  )
  expect(grouped.report.total).toBeNull()
  expect(grouped.matches.size).toBe(0)
  expect(moduleCut.report.total).toBeNull()
  expect(moduleCut.matches.size).toBe(0)
  expect(piped.matches.size).toBe(0)
  expect(piped.report.total).toBeNull()
  expect(split.matches.size).toBe(0)
  expect(split.report).toMatchObject({
    parts: [{ quantity: null }],
    total: null,
  })
})

it('does not light up a pattern copy for the inherited seed cap', () => {
  const seed = { ...solid('a').value, startCapId: 'seed-cap' }
  const copy = { ...solid('b').value, startCapId: 'seed-cap' }
  const graph: ArtifactGraph = new Map()
  const selectedRows = (id: string) => {
    const selected = new Set([id])
    return [
      rowIsSelected(
        new Map([[seed.artifactId, seed]]),
        [{ type: 'solid3d', solid3d_id: seed.artifactId }],
        graph,
        selected
      ),
      rowIsSelected(
        new Map([[copy.artifactId, copy]]),
        [{ type: 'face', face_id: 'copy-cap' }],
        graph,
        selected
      ),
    ]
  }
  expect(selectedRows('seed-cap')).toEqual([true, false])
  expect(selectedRows('copy-cap')).toEqual([false, true])
  expect(selectedRows('body-b')).toEqual([false, true])
})

it('maps all pattern copies to their faces without restoring a consumed seed', () => {
  const codeRef = {
    range: [0, 0, 0] as [number, number, number],
    pathToNode: [],
    nodePath: { steps: [] },
  }
  const graph: ArtifactGraph = new Map()
  graph.set('seed', {
    type: 'sweep',
    id: 'seed',
    pathId: 'path',
    subType: 'extrusion',
    method: 'merge',
    surfaceIds: [],
    edgeIds: [],
    trajectoryId: null,
    consumed: true,
    codeRef,
  })
  graph.set('pattern', {
    type: 'pattern',
    id: 'pattern',
    subType: 'linear',
    sourceId: 'seed',
    copyIds: ['b', 'c'],
    copyFaceIds: ['f1', 'f2'],
    copyEdgeIds: [],
    codeRef,
  })
  const seed = graph.get('seed')
  if (seed?.type === 'sweep') {
    const clone = solid('clone').value
    graph.set(clone.artifactId, {
      ...seed,
      id: clone.artifactId,
      consumed: false,
    })
    expect(
      rowReferences(new Set([clone.artifactId]), selectableBodies(graph))
    ).toEqual([{ type: 'solid3d', solid3d_id: clone.artifactId }])
  }
  const bodies = selectableBodies(graph)
  expect(bodies.has('seed')).toBe(false)
  expect(rowReferences(new Set(['b', 'c']), bodies)).toEqual([
    { type: 'face', face_id: 'f1' },
    { type: 'face', face_id: 'f2' },
  ])
  expect(rowReferences(new Set(['c']), bodies)).toBeUndefined()
  graph.set('cut', {
    type: 'compositeSolid',
    id: 'cut',
    consumed: false,
    subType: 'subtract',
    solidIds: ['b'],
    toolIds: ['local'],
    codeRef,
  })
  const afterCut = selectableBodies(graph)
  expect(afterCut.has('b')).toBe(false)
  expect(rowReferences(new Set(['b', 'c']), afterCut)).toBeUndefined()
})
