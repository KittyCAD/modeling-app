import { describe, expect, it } from 'vitest'
import { DoubleSide, FrontSide, MeshStandardMaterial, type Mesh } from 'three'
import { MeshStandardNodeMaterial } from 'three/webgpu'
import { applyFieldMeshMaterial } from '@src/clientSideScene/localRenderer/implicit/appearance'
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

describe('field appearances', () => {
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
        { ...bodyA, body: 'five', material: { ...red, opacity: 0.3 } },
      ],
    })
    const models = meshFromPackedFieldScene(packed).children as Mesh<
      Mesh['geometry'],
      MeshStandardNodeMaterial
    >[]
    const [a, b, c, d, e] = models
    expect(models).toHaveLength(5)
    expect(a.geometry).toBe(c.geometry)
    expect(a.material).toBe(b.material)
    expect(a.material).not.toBe(c.material)
    expect(c.material.depthNode).toBe(a.material.depthNode)
    expect(a.material.color.toArray()).toEqual(red.baseColor)
    expect(c.material.color.toArray()).toEqual(blue.baseColor)
    expect(c.material.roughness).toBe(0.35)
    expect(c.material.metalness).toBe(0.5)
    expect(d.material.color.toArray()).toEqual([0.9, 0.9, 0.9])
    expect(d.material).toMatchObject({ metalness: 1, roughness: 0.7 })
    expect(a.material).toMatchObject({
      opacity: 1,
      transparent: false,
      depthWrite: true,
    })
    expect(e.geometry).toBe(a.geometry)
    expect(e.material).not.toBe(a.material)
    expect(e.material).toMatchObject({
      opacity: 0.3,
      transparent: true,
      depthWrite: false,
    })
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
    expect(
      packFieldScene({ ...packet, material: { ...red, opacity: 0 } }).bodies[0]
        .material
    ).toEqual({ ...red, opacity: 0 })
    expect(
      packFieldScene({ ...packet, material: { ...red, opacity: 1 } }).bodies[0]
        .material
    ).toEqual(red)
    expect(() =>
      packFieldScene({ ...packet, material: { ...red, roughness: 1.5 } })
    ).toThrow('Invalid field material')
    for (const opacity of [-0.1, 1.1, NaN, Infinity, '0.3', null]) {
      expect(() =>
        packFieldScene({ ...packet, material: { ...red, opacity } })
      ).toThrow('Invalid field material')
    }
  })

  it.each([MeshStandardMaterial, MeshStandardNodeMaterial])(
    'configures extracted mesh transparency and restores opaque defaults for %s',
    (Material) => {
      const material = new Material()
      applyFieldMeshMaterial(material, {
        baseColor: [0.8, 0.8, 0.8],
        metalness: 0,
        roughness: 1,
        opacity: 0.3,
      })
      expect(material).toMatchObject({
        side: FrontSide,
        opacity: 0.3,
        transparent: true,
        depthWrite: false,
      })
      applyFieldMeshMaterial(material)
      expect(material).toMatchObject({
        side: DoubleSide,
        opacity: 1,
        transparent: false,
        depthWrite: true,
      })
    }
  )
})
