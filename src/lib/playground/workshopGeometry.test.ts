import { workshopGeometry } from '@src/lib/playground/workshopGeometry'
import { BufferGeometry, Material } from 'three'
import { expect, it, vi } from 'vitest'

function glb(document: object, data = new Uint8Array()) {
  const json = new TextEncoder().encode(
    JSON.stringify({
      asset: { version: '2.0', generator: 'Zoo Geometry Engine' },
      ...document,
    })
  )
  const padded = Math.ceil(json.length / 4) * 4
  const bytes = new Uint8Array(28 + padded + data.length)
  const header = new DataView(bytes.buffer)
  header.setUint32(0, 0x46546c67, true)
  header.setUint32(4, 2, true)
  header.setUint32(8, bytes.length, true)
  header.setUint32(12, padded, true)
  header.setUint32(16, 0x4e4f534a, true)
  bytes.fill(32, 20, 20 + padded)
  bytes.set(json, 20)
  header.setUint32(20 + padded, data.length, true)
  header.setUint32(24 + padded, 0x004e4942, true)
  bytes.set(data, 28 + padded)
  return bytes
}

function triangle(mode = 4) {
  const data = new Uint8Array(44)
  new Float32Array(data.buffer).set([0, 0, 0, 1, 0, 0, 0, 1, 0])
  new Uint16Array(data.buffer, 36).set([2, 0, 1])
  return glb(
    {
      scenes: [{ nodes: [0] }],
      nodes: [
        { translation: [1, 2, 3], children: [1] },
        { mesh: 0, scale: [-2, 3, 4] },
      ],
      meshes: [
        {
          primitives: [
            { attributes: { POSITION: 0 }, indices: 1, material: 0, mode },
          ],
        },
      ],
      materials: [
        { pbrMetallicRoughness: { baseColorFactor: [1, 0.5, 0, 1] } },
      ],
      buffers: [{ byteLength: 44 }],
      bufferViews: [
        { buffer: 0, byteLength: 36 },
        { buffer: 0, byteOffset: 36, byteLength: 6 },
      ],
      accessors: [
        {
          bufferView: 0,
          componentType: 5126,
          type: 'VEC3',
          count: 3,
          min: [0, 0, 0],
          max: [1, 1, 0],
        },
        { bufferView: 1, componentType: 5123, type: 'SCALAR', count: 3 },
      ],
    },
    data
  )
}

it('bakes indexed faces, reflected instances and KCL colors from a binary subview', async () => {
  const model = triangle()
  const larger = new Uint8Array(model.length + 8)
  larger.set(model, 4)
  const disposeGeometry = vi.spyOn(BufferGeometry.prototype, 'dispose')
  const disposeMaterial = vi.spyOn(Material.prototype, 'dispose')
  try {
    const result = await workshopGeometry(larger.subarray(4, -4))
    expect([...result.positions]).toEqual([1, 5, 3, -1, 2, 3, 1, 2, 3])
    for (let i = 0; i < 9; i += 3) {
      expect(result.normals[i]).toBeCloseTo(0)
      expect(result.normals[i + 1]).toBeCloseTo(0)
      expect(result.normals[i + 2]).toBeCloseTo(1)
      expect([...result.colors.subarray(i, i + 3)]).toEqual([
        1,
        expect.closeTo(0.21404, 4),
        0,
      ])
    }
    expect(disposeGeometry).toHaveBeenCalledOnce()
    expect(disposeMaterial).toHaveBeenCalledOnce()
  } finally {
    disposeGeometry.mockRestore()
    disposeMaterial.mockRestore()
  }
})

it('uses a closed sketch in its exported plane when there is no solid scene', async () => {
  const sketch = glb({
    extensionsUsed: ['KITTYCAD_boundary_representation'],
    extensions: {
      KITTYCAD_boundary_representation: {
        loops: [{ edges: [[0, 1]] }],
        edges: [{ curve: [0, 1], t: [0, 2 * Math.PI], closed: true }],
        curves3D: [
          { type: 'circle', circle: { radius: 0.01, origin: [0, 0, 2] } },
        ],
      },
    },
    extras: {
      KITTYCAD: {
        regions: [
          {
            regionId: 'profile',
            planeOrigin: [0, 0, 2],
            planeXAxis: [1, 0, 0],
            planeYAxis: [0, 1, 0],
            outerLoop: 0,
          },
        ],
      },
    },
  })
  const { positions } = await workshopGeometry(sketch)
  expect(positions.length).toBeGreaterThan(9)
  expect(positions.every((value, i) => i % 3 !== 2 || value === 2)).toBe(true)
})

it('reads interleaved face data and excludes transparent bodies and linework', async () => {
  const vertices = new Float32Array([
    0, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0,
    0, 1,
  ])
  const attributes = { POSITION: 0, NORMAL: 1, COLOR_0: 2 }
  const { byteLength } = vertices
  const result = await workshopGeometry(
    glb(
      {
        scenes: [{ nodes: [0] }],
        nodes: [{ mesh: 0 }],
        meshes: [
          {
            primitives: [
              { attributes },
              { attributes, mode: 3 },
              { attributes, material: 0 },
            ],
          },
        ],
        materials: [
          {
            alphaMode: 'BLEND',
            pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 0] },
          },
        ],
        buffers: [{ byteLength }],
        bufferViews: [{ buffer: 0, byteLength, byteStride: 36 }],
        accessors: [0, 12, 24].map((byteOffset) => ({
          bufferView: 0,
          byteOffset,
          count: 3,
          componentType: 5126,
          type: 'VEC3',
          min: [0, 0, 0],
          max: [1, 1, 1],
        })),
      },
      new Uint8Array(vertices.buffer)
    )
  )
  expect([...result.colors]).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1])
  expect([...result.normals]).toEqual([0, 0, 1, 0, 0, 1, 0, 0, 1])
})

it('rejects empty, line-only and non-binary results', async () => {
  await expect(workshopGeometry(glb({}))).rejects.toThrow('No model faces')
  await expect(workshopGeometry(triangle(3))).rejects.toThrow('No model faces')
  await expect(workshopGeometry(new Uint8Array())).rejects.toThrow(
    'binary glTF'
  )
})

it('rejects external references before loading them', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch')
  const uri = 'https://example.invalid/file'
  try {
    for (const document of [
      { images: [{ uri }] },
      { buffers: [{ uri, byteLength: 42 }] },
    ]) {
      await expect(workshopGeometry(glb(document))).rejects.toThrow(
        'self-contained'
      )
    }
    expect(fetch).not.toHaveBeenCalled()
  } finally {
    fetch.mockRestore()
  }
})
