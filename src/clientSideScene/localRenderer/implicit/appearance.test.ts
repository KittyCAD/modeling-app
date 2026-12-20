import { describe, expect, it } from 'vitest'
import type { Mesh } from 'three'
import type { MeshStandardNodeMaterial } from 'three/webgpu'
import {
  meshFromPackedFieldScene,
  packFieldScene,
} from '@src/clientSideScene/localRenderer/implicit/field'

const bounds = [
  [0, 0, 0],
  [4, 4, 4],
]
const prototype = {
  id: 'seed',
  bounds,
  nodes: [
    {
      op: 'base',
      origin: [0, 0, 0],
      x: [1, 0, 0],
      y: [0, 1, 0],
      normal: [0, 0, 1],
      length: 4,
      curves: [['circle', [2, 2], 2]],
    },
  ],
}

const transform = {
  origin: [0, 0, 0],
  axes: [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
}

const red = { baseColor: [0.8, 0.15, 0.1], metalness: 0.25, roughness: 0.6 }
const blue = { baseColor: [0.1, 0.3, 0.75], metalness: 0.5, roughness: 0.35 }

describe('opaque field appearances', () => {
  it('retains per-body colors and preserves shared geometry for differently styled copies', () => {
    const bodyA = {
      body: 'one',
      bounds,
      prototype: 'seed',
      transform,
      material: red,
    }
    const packed = packFieldScene({
      version: 2,
      revision: 0,
      prototypes: [prototype],
      bodies: [
        bodyA,
        { ...bodyA, body: 'two' },
        { ...bodyA, body: 'three', material: blue },
        { ...bodyA, body: 'four', material: undefined },
      ],
    })
    const models = meshFromPackedFieldScene(packed).children as Mesh<
      Mesh['geometry'],
      MeshStandardNodeMaterial
    >[]
    const [a, b, c, d] = models
    expect(models).toHaveLength(4)
    expect(a.geometry).toBe(c.geometry)
    expect(a.material).toBe(b.material)
    expect(a.material).not.toBe(c.material)
    expect(c.material.depthNode).toBe(a.material.depthNode)
    expect(a.material.color.getHexString()).toBe('cc261a')
    expect(c.material.color.getHexString()).toBe('1a4dbf')
    expect(c.material.roughness).toBe(0.35)
    expect(c.material.metalness).toBe(0.5)
    expect(d.material.color.getHexString()).toBe('9da7b0')
    expect(d.material.metalness).toBe(0)
    expect(d.material.roughness).toBe(1)
  })

  it('rejects invalid material metadata and accepts material on a v1 body', () => {
    const packet = {
      version: 1,
      revision: 0,
      ...prototype,
      body: 'body',
      material: red,
    }
    const packed = packFieldScene(packet)
    expect(packed.bodies[0].material).toEqual(red)
    expect(() =>
      packFieldScene({ ...packet, material: { ...red, roughness: 1.5 } })
    ).toThrow('Invalid field material')
  })
})
