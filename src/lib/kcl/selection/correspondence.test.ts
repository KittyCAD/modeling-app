import { expect, it, vi } from 'vitest'
import fc from 'fast-check'
import type { Artifact, ArtifactGraph, SourceRange } from '@src/lang/wasm'
import {
  createArtifactCorrespondence,
  explanationPolicy,
  directPickingPolicy,
  resolvePickingCandidates,
} from '@src/lib/kcl/selection/correspondence'
import { getCodeRefsFromEntityReference } from '@src/lib/selections'

function codeRef(start: number, end: number, module = 0) {
  return {
    range: [start, end, module] as SourceRange,
    pathToNode: [],
    nodePath: { steps: [] },
  }
}
function graph(): ArtifactGraph {
  const artifacts: Artifact[] = [
    {
      type: 'segment',
      id: 'segment',
      pathId: 'path',
      codeRef: codeRef(10, 20),
      edgeIds: [],
      commonSurfaceIds: [],
    },
    {
      type: 'sweep',
      id: 'extrude',
      subType: 'extrusion',
      trajectoryId: null,
      method: 'new',
      codeRef: codeRef(30, 50),
      pathId: 'path',
      surfaceIds: ['wall'],
      edgeIds: [],
      consumed: false,
    },
    {
      type: 'wall',
      id: 'wall',
      segId: 'segment',
      faceCodeRef: codeRef(30, 50),
      cmdId: 'cmd',
      sweepId: 'extrude',
      pathIds: [],
      edgeCutEdgeIds: [],
    },
  ]
  return new Map(artifacts.map((artifact) => [artifact.id, artifact]))
}

it('explains a wall through both its segment and generating operation without making it a profile candidate', () => {
  const query = createArtifactCorrespondence(graph())
  expect(query.forEntity({ type: 'face', face_id: 'wall' })).toEqual([
    expect.objectContaining({ relation: 'derived-from', range: [10, 20, 0] }),
    expect.objectContaining({ relation: 'generated-by', range: [30, 50, 0] }),
  ])
  const candidates = query.forCode([32, 32, 0], directPickingPolicy)
  expect(
    resolvePickingCandidates(
      [candidates],
      (entity) => entity.type === 'solid3d',
      false
    )
  ).toEqual([{ type: 'solid3d', solid3d_id: 'extrude' }])
  expect(
    resolvePickingCandidates(
      [candidates],
      (entity) => entity.type === 'solid2d',
      true
    )
  ).toBeInstanceOf(Error)
  expect(
    resolvePickingCandidates(
      [query.forCode([12, 12, 0])],
      (entity) => entity.type === 'face',
      true
    )
  ).toBeInstanceOf(Error)
})

it('indexes consumed segments once and preserves edge-cut provenance', () => {
  const artifacts = graph()
  for (let i = 0; i < 10; i++) {
    const edgeCutId = `cut-${i}`
    artifacts.set(edgeCutId, {
      type: 'edgeCut',
      id: edgeCutId,
      subType: 'fillet',
      codeRef: codeRef(60, 70),
      edgeIds: [],
    })
    artifacts.set(`consumed-${i}`, {
      type: 'segment',
      id: `consumed-${i}`,
      edgeCutId,
      pathId: 'path',
      codeRef: codeRef(10, 20),
      edgeIds: [],
      commonSurfaceIds: [],
    })
  }
  const scans = vi.spyOn(artifacts, 'values')
  const query = createArtifactCorrespondence(artifacts)
  expect(query.forCode([80, 80, 0])).toEqual([])
  expect(query.forCode([80, 80, 0])).toEqual([])
  expect(scans).toHaveBeenCalledTimes(3)
  expect(query.forEntity({ type: 'face', face_id: 'cut-0' })).toEqual([
    expect.objectContaining({ relation: 'generated-by', range: [60, 70, 0] }),
    expect.objectContaining({ relation: 'derived-from', range: [10, 20, 0] }),
  ])
})

it('preserves the legacy face-to-code policy after extraction', () => {
  expect(
    getCodeRefsFromEntityReference({ type: 'face', face_id: 'wall' }, graph())
  ).toEqual([{ range: [10, 20, 0] }, { range: [30, 50, 0] }])
})

it('requires one unambiguous direct candidate for each source selection even for a multiple argument', () => {
  const artifacts = graph()
  artifacts.set('second', {
    type: 'segment',
    id: 'second',
    pathId: 'path',
    codeRef: codeRef(10, 20),
    edgeIds: [],
    commonSurfaceIds: [],
  })
  const query = createArtifactCorrespondence(artifacts)
  expect(
    resolvePickingCandidates([query.forCode([12, 12, 0])], () => true, true)
  ).toBeInstanceOf(Error)
  expect(
    resolvePickingCandidates([query.forCode([32, 32, 0]), []], () => true, true)
  ).toBeInstanceOf(Error)
})

it('never matches offsets in another module and relation policies only remove explanations', () => {
  fc.assert(
    fc.property(fc.integer({ min: 1, max: 100 }), (module) => {
      const query = createArtifactCorrespondence(graph())
      expect(query.forCode([10, 50, module])).toEqual([])
      const all = query.forEntity(
        { type: 'face', face_id: 'wall' },
        explanationPolicy
      )
      const direct = query.forEntity(
        { type: 'face', face_id: 'wall' },
        directPickingPolicy
      )
      expect(
        direct.every((item) =>
          all.some(
            (other) =>
              other.relation === item.relation &&
              other.sourceArtifactId === item.sourceArtifactId
          )
        )
      ).toBe(true)
      expect(direct.map((item) => item.relation)).toEqual(['generated-by'])
    })
  )
})

it('picks the region declared in Code instead of its generated boundary edge', () => {
  const artifacts: ArtifactGraph = new Map()
  const source = codeRef(10, 40)
  artifacts.set('profile', {
    type: 'path',
    subType: 'region',
    id: 'profile',
    codeRef: source,
    planeId: 'plane',
    segIds: ['boundary'],
    trajectorySweepId: null,
    consumed: false,
  })
  artifacts.set('boundary', {
    type: 'segment',
    id: 'boundary',
    pathId: 'profile',
    codeRef: source,
    edgeIds: [],
    commonSurfaceIds: [],
  })
  const matches = createArtifactCorrespondence(artifacts).forCode([0, 40, 0])
  expect(resolvePickingCandidates([matches], () => true, false)).toEqual([
    { type: 'region', region_id: 'profile' },
  ])
  expect(
    resolvePickingCandidates(
      [matches],
      (entity) => entity.type === 'segment',
      false
    )
  ).toEqual([{ type: 'segment', path_id: 'profile', segment_id: 'boundary' }])
})

it('selects a cloned sweep over its copied profile while keeping unrelated segments ambiguous', () => {
  const artifacts = graph()
  const edge = artifacts.get('segment')
  if (edge?.type !== 'segment') throw new Error('Expected the profile segment')
  artifacts.set(edge.id, { ...edge, codeRef: codeRef(30, 50) })
  const pick = () =>
    resolvePickingCandidates(
      [createArtifactCorrespondence(artifacts).forCode([28, 50, 0])],
      () => true,
      true
    )
  expect(pick()).toEqual([{ type: 'solid3d', solid3d_id: 'extrude' }])
  artifacts.set(edge.id, { ...edge, pathId: 'other', codeRef: codeRef(30, 50) })
  expect(pick()).toBeInstanceOf(Error)
})
