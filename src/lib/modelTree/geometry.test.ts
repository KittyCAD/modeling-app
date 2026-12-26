import { expect, it } from 'vitest'
import { readGeometry } from '@src/lib/modelTree/geometry'

it('matches instances of a shared mesh to their own solid IDs and world positions', async () => {
  const extension = 'KITTYCAD_boundary_representation'
  const gltf = {
    asset: { version: '2.0' },
    extensionsUsed: [extension],
    extensions: {
      [extension]: {
        solids: ['pump', 'rail'].map((uuid) => ({
          extras: { KITTYCAD: { uuid } },
        })),
      },
    },
    accessors: [
      {
        componentType: 5126,
        type: 'VEC3',
        count: 3,
        min: [0, 0, 0],
        max: [0, 0, 0],
      },
    ],
    meshes: [
      {
        primitives: [
          { attributes: { POSITION: 0 } },
          { attributes: { POSITION: 0 } },
        ],
      },
    ],
    nodes: [
      { children: [1, 2], translation: [0, 2, 0] },
      {
        mesh: 0,
        translation: [5, 0, 0],
        extensions: { [extension]: { solid: 1 } },
      },
      {
        mesh: 0,
        translation: [9, 0, 0],
        extensions: { [extension]: { solid: 0 } },
      },
    ],
    scenes: [{ nodes: [0] }],
    scene: 0,
  }
  const bytes = new TextEncoder().encode(JSON.stringify(gltf))
  const result = await readGeometry(bytes, new Set(['pump', 'rail']))
  expect([...result.keys()].sort()).toEqual(['pump', 'rail'])
  for (const [id, x] of [
    ['pump', 9],
    ['rail', 5],
  ] as const) {
    expect(result.get(id)?.points).toEqual(Array(6).fill([x, 2, 0]))
    expect(result.get(id)?.triangles).toHaveLength(2)
  }
})
