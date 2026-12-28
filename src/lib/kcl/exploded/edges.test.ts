import { expect, it } from 'vitest'
import { assemblyEdges } from '@src/lib/kcl/exploded/edges'
import type { KittyCadGltfMetadata } from '@src/clientSideScene/localRenderer/KITTYCAD_GLTF'

it('draws only the CAD edges belonging to the visible child after separation', () => {
  const gltf: KittyCadGltfMetadata = {
    userData: {
      gltfExtensions: {
        KITTYCAD_boundary_representation: {
          solids: ['left', 'right'].map((uuid, i) => ({
            mesh: i,
            shells: [[i, 1]],
            extras: { KITTYCAD: { uuid, material: 0 } },
          })),
          shells: [
            { faces: [[0, 1]] },
            {
              faces: [
                [1, 1],
                [2, 1],
              ],
            },
          ],
          surfaces: [
            {
              type: 'plane',
              plane: { origin: [0, 0, 0], xAxis: [1, 0, 0], yAxis: [0, 1, 0] },
              extras: { KITTYCAD: { uuid: 'surface' } },
            },
          ],
          faces: [
            {
              loops: [[0, 1]],
              surface: [0, 1],
              extras: { KITTYCAD: { uuid: 'face0' } },
            },
            {
              loops: [[1, 1]],
              surface: [0, 1],
              extras: { KITTYCAD: { uuid: 'face1' } },
            },
            {
              loops: [],
              surface: [0, 1],
              extras: { KITTYCAD: { uuid: 'closed' } },
            },
          ],
          loops: [
            {
              edges: [
                [0, 1],
                [0, -1],
              ],
            },
            { edges: [[1, 1]] },
          ],
          vertices: [
            [0, 0, 0],
            [1, 0, 0],
            [2, 0, 0],
          ],
          edges: [0, 1].map((i) => ({
            extras: { KITTYCAD: { uuid: String(i) } },
            curve: [0, 1],
            t: [0, 1],
            start: i,
            end: i + 1,
          })),
          curves3D: [
            { type: 'line', line: { origin: [0, 0, 0], direction: [1, 0, 0] } },
          ],
        },
      },
    },
  }
  const build = assemblyEdges(gltf)!
  for (const [ids, expectedStarts] of [
    [undefined, [0, 1]],
    [['left'], [0]],
    [['right'], [1]],
  ] as const) {
    const edges = build(ids && [...ids])
    try {
      const starts = edges.lines.geometry.getAttribute('instanceStart')
      expect(
        Array.from({ length: starts.count }, (_, i) => starts.getX(i))
      ).toEqual(expectedStarts)
    } finally {
      edges.dispose()
    }
  }
})
