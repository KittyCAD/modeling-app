import {
  brepFaceBoundaries,
  brepSelectionBody,
  sharedBrepEdgeIds,
  type KITTYCAD_GLTF_BREP,
} from '@src/clientSideScene/localRenderer/KITTYCAD_GLTF'
import {
  matchNativeEdgeCandidates,
  type NativeSelectionBody,
} from '@src/clientSideScene/localRenderer/edgeCandidates'
import { expect, it } from 'vitest'

it('checks all shared edges on the picked owner even when a side pair is ambiguous', () => {
  const uuid = (value: string) => ({ extras: { KITTYCAD: { uuid: value } } })
  const brep: KITTYCAD_GLTF_BREP = {
    solids: [
      {
        shells: [[0, 1]],
        mesh: 0,
        extras: { KITTYCAD: { uuid: 'body', material: 0 } },
      },
    ],
    shells: [
      {
        faces: [
          [0, 1],
          [1, 1],
        ],
      },
    ],
    faces: [
      { surface: [0, 1], loops: [[0, 1]], ...uuid('wall') },
      { surface: [1, 1], loops: [[1, 1]], ...uuid('cap') },
    ],
    loops: [
      {
        edges: [
          [0, 1],
          [1, 1],
          [2, 1],
        ],
      },
      {
        edges: [
          [1, 1],
          [0, 1],
        ],
      },
    ],
    edges: ['picked', 'other', 'unshared'].map((id) => ({
      curve: [0, 1],
      t: [0, 1],
      closed: true,
      ...uuid(id),
    })),
    vertices: [],
    surfaces: [],
    curves3D: [],
  }

  expect(sharedBrepEdgeIds(brep, 'body', ['wall', 'cap'])).toEqual(
    new Set(['picked', 'other'])
  )
  expect(
    sharedBrepEdgeIds(brep, 'different-owner', ['wall', 'cap'])
  ).toBeUndefined()

  const topology = brepSelectionBody(brep, 'body')
  expect(topology).toEqual({
    bodyId: 'body',
    faces: ['wall', 'cap'],
    edges: [
      ['picked', null, null, [0, 1]],
      ['other', null, null, [0, 1]],
      ['unshared', null, null, [0]],
    ],
  })
  expect(brepSelectionBody(brep, 'different-owner')).toBeUndefined()

  expect(brepFaceBoundaries(brep, 'body', 'wall')).toBeUndefined()
  brep.edges[0].extras.KITTYCAD.primitiveIndex = 8
  brep.edges[1].extras.KITTYCAD.primitiveIndex = 3
  brep.edges[2].extras.KITTYCAD.primitiveIndex = 6
  brep.loops[0].edges.push([2, 0]) // A seam visits the same edge twice.
  brep.faces[0].loops.push([2, 1])
  brep.loops.push({ edges: [[1, 1]] })
  brep.loops[0].edges = brep.loops[0].edges.filter(([index]) => index !== 1)
  expect(brepFaceBoundaries(brep, 'body', 'wall')).toEqual([
    { id: 'other', primitiveIndex: 3, loop: 'INNER' },
    { id: 'picked', primitiveIndex: 8, loop: 'OUTER' },
  ])

  brep.edges[1].extras.KITTYCAD.uuid = ''
  expect(sharedBrepEdgeIds(brep, 'body', ['wall', 'cap'])).toBeUndefined()
  expect(brepSelectionBody(brep, 'body')).toBeUndefined()
})

it('narrows grouped split edges by end-face incidence and keeps intentional multiple results', () => {
  const body: NativeSelectionBody = {
    bodyId: 'cut',
    faces: ['front-left', 'front-right', 'cap', 'notch-left', 'notch-right'],
    edges: [
      ['left', 0, 1, [0, 2]],
      ['right', 2, 3, [1, 2]],
      ['notch-left-boundary', 1, 4, [3, 2]],
      ['notch-right-boundary', 2, 5, [4, 2]],
    ],
  }
  const sideFaces = [['front-right', 'front-left'], ['cap']] as const
  const both = matchNativeEdgeCandidates(body, { sideFaces })
  expect(both).toEqual({
    order: 'native',
    edges: [
      { owner: 'cut', id: 'left', primitiveIndex: 0 },
      { owner: 'cut', id: 'right', primitiveIndex: 1 },
    ],
  })
  expect(
    matchNativeEdgeCandidates(body, { sideFaces, endFaces: [['notch-right']] })
      ?.edges
  ).toEqual([both?.edges[1]])
  expect(
    matchNativeEdgeCandidates(body, {
      sideFaces,
      endFaces: [['notch-left', 'notch-right']],
    })?.edges
  ).toEqual(both?.edges)
  expect(
    matchNativeEdgeCandidates(body, {
      sideFaces,
      endFaces: [['notch-left'], ['notch-right']],
    })?.edges
  ).toEqual([])
  expect(
    matchNativeEdgeCandidates(body, {
      sideFaces: [['front-left'], ['front-left']],
    })?.edges
  ).toEqual([])
  expect(
    matchNativeEdgeCandidates(body, { sideFaces, endFaces: [['unknown']] })
  ).toBeUndefined()
})

it('keeps indistinguishable cylinder edges ordered by native primitive index', () => {
  const body: NativeSelectionBody = {
    bodyId: 'drilled',
    faces: ['outside', 'bore', 'cap'],
    edges: [
      ['end-rim', null, null, [0, 1]],
      ['cap-edge', null, null, [0, 2]],
      ['entry-rim', null, null, [0, 1]],
    ],
  }
  const sideFaces = [['bore'], ['outside']] as const
  expect(matchNativeEdgeCandidates(body, { sideFaces })).toEqual({
    order: 'native',
    edges: [
      { owner: 'drilled', id: 'end-rim', primitiveIndex: 0 },
      { owner: 'drilled', id: 'entry-rim', primitiveIndex: 2 },
    ],
  })
  expect(
    matchNativeEdgeCandidates(body, { sideFaces, endFaces: [['cap']] })?.edges
  ).toEqual([])
})
