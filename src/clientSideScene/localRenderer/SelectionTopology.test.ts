import { SelectionTopology } from '@src/clientSideScene/localRenderer/SelectionTopology'
import { describe, expect, it } from 'vitest'

describe('SelectionTopology', () => {
  it('keeps both seam trims in the side-face payload', () => {
    const topology = new SelectionTopology([
      {
        bodyId: 'body',
        faces: ['seam-face'],
        faceEdges: [[1, 0, 1]],
        edges: [
          ['boundary', 0, 1, [0]],
          ['seam', 0, 1, [0, 0]],
        ],
      },
    ])
    const seam = topology.reference('seam')
    expect(seam).toMatchObject({
      type: 'edge',
      side_faces: ['seam-face', 'seam-face'],
      index: 1,
    })
    expect(seam?.type === 'edge' && topology.resolveEdge(seam)).toEqual([
      'seam',
    ])

    const boundary = topology.reference('boundary')
    expect(boundary).toMatchObject({
      type: 'edge',
      side_faces: ['seam-face'],
      index: 1,
    })
    expect(boundary?.type === 'edge' && topology.resolveEdge(boundary)).toEqual(
      ['boundary']
    )
  })

  it('includes shared edges from inner loops in two-face references', () => {
    const topology = new SelectionTopology([
      {
        bodyId: 'body',
        faces: ['top', 'hole'],
        faceEdges: [[], [0]],
        edges: [['hole-rim', 0, 0, [0, 1]]],
      },
    ])
    const reference = topology.reference('hole-rim')
    expect(reference).toMatchObject({
      type: 'edge',
      side_faces: ['top', 'hole'],
    })
    expect(
      reference?.type === 'edge' && topology.resolveEdge(reference)
    ).toEqual(['hole-rim'])
  })

  it('uses the minimum endpoint face set that resolves the chosen edge', () => {
    const topology = new SelectionTopology([
      {
        bodyId: 'body',
        faces: ['front', 'back', 'left', 'top'],
        faceEdges: [
          [0, 1, 2],
          [0, 1, 2],
          [3, 4],
          [5, 6],
        ],
        edges: [
          ['target', 0, 1, [0, 1]],
          ['left-copy', 2, 3, [0, 1]],
          ['top-copy', 4, 5, [0, 1]],
          ['left-at-target', 0, 6, [2]],
          ['left-at-copy', 2, 7, [2]],
          ['top-at-target', 1, 8, [3]],
          ['top-at-copy', 4, 9, [3]],
        ],
      },
    ])
    const reference = topology.reference('target')
    expect(reference).toMatchObject({
      type: 'edge',
      end_faces: ['left', 'top'],
    })
    expect(
      reference?.type === 'edge' && topology.resolveEdge(reference)
    ).toEqual(['target'])
    expect(reference).not.toHaveProperty('index')
  })
})
