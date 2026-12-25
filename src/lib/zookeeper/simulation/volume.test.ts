import { expect, it } from 'vitest'
import { zlibSync } from 'three/examples/jsm/libs/fflate.module.js'
import {
  readVolume,
  surfaceFor,
  boundary,
} from '@src/lib/zookeeper/simulation/volume'
import { coloredSurface } from '@src/lib/zookeeper/simulation/meshViewport'

const vertices = new Float32Array([
  0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0.5, 0, 0, 0,
  0.5, 0.5, 0, 0.5, 0, 0.5, 0.5,
])

function array(name: string, type: string, values: ArrayBufferView) {
  const block = zlibSync(new Uint8Array(values.buffer))
  const header = new Uint32Array([1, 32768, values.byteLength, block.length])
  const encode = (arr: Uint8Array) => btoa(String.fromCharCode(...arr))
  return (
    '<DataArray format="binary" type="' +
    type +
    '" Name="' +
    name +
    '">' +
    encode(new Uint8Array(header.buffer)) +
    encode(block) +
    '</DataArray>'
  )
}

function example(last = 9n, scalar = 'S_Mises') {
  const text = [
    '<VTKFile type="UnstructuredGrid" byte_order="LittleEndian" compressor="vtkZLibDataCompressor">',
    '<UnstructuredGrid><Piece NumberOfPoints="10" NumberOfCells="1">',
    array(
      'U',
      'Float64',
      new Float64Array(vertices).map((x, i) => (i % 3 === 0 ? x * 0.1 : 0))
    ),
    array(
      scalar,
      'Float64',
      Float64Array.from({ length: 10 }, (_, i) => vertices[i * 3 + 2] * 100)
    ),
    array('Points', 'Float32', vertices),
    array('types', 'UInt8', new Uint8Array([24])),
    array('offsets', 'Int64', new BigInt64Array([10n])),
    array(
      'connectivity',
      'Int64',
      new BigInt64Array([0n, 1n, 2n, 3n, 4n, 5n, 6n, 7n, 8n, last])
    ),
    '</Piece></UnstructuredGrid></VTKFile>',
  ].join('\n')
  return readVolume(new TextEncoder().encode(text))
}

it('reads solver fields,  interpolates section vertices', () => {
  const grid = example()
  if (grid instanceof Error) throw grid
  expect(grid.boundary.length).toBe(16 * 3)
  expect(grid.fields.von_mises?.range).toEqual({ min: 0, max: 100 })
  expect(grid.fields.displacement?.values[1]).toBeCloseTo(0.1)
  const cut = surfaceFor(grid, grid.fields.von_mises!.values, {
    axis: 2,
    percent: 25,
  })
  expect(cut.values.length).toBeGreaterThan(10)
  for (const id of cut.triangles) {
    expect(cut.xyz[id * 3 + 2]).toBeLessThanOrEqual(0.25)
    if (id >= 10) expect(cut.values[id]).toBeCloseTo(25)
  }
  expect(
    cut.triangles.some(
      (_, i, tri) =>
        i % 3 === 0 && tri[i] >= 10 && tri[i + 1] >= 10 && tri[i + 2] >= 10
    )
  ).toBe(true)
})

it('removes a shared tetrahedron face and rejects an out-of-bounds node', () => {
  const indices = Uint32Array.from([
    0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0, 2, 1, 10, 6, 5, 4, 11, 12, 13,
  ])
  expect(boundary(indices, 10)).toHaveLength(6 * 4 * 3)
  expect(example(10n)).toBeInstanceOf(Error)
  expect(example(9n, 'p')).toEqual(
    new Error('Missing or ambiguous solver fields.')
  )
  expect(readVolume(new Uint8Array())).toBeInstanceOf(Error)
})

it('retains the exported vertex colors and rejects an ordinary uncolored part', () => {
  const geometry = (s: string) =>
    coloredSurface([...new TextEncoder().encode(s)])
  const result = geometry(
    'v 0 0 0 1 0 0\nv 1 0 0 0 1 0\nv 0 1 0 0 0 1\nf 1 2 3'
  )
  if (result instanceof Error) throw result
  expect(Array.from(result.getAttribute('color').array)).toEqual([
    1, 0, 0, 0, 1, 0, 0, 0, 1,
  ])
  result.dispose()
  expect(geometry('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3')).toBeInstanceOf(Error)
})

it('reads OpenFOAM linear tetrahedra and uses physical pressure instead of kinematic pressure', () => {
  const text = [
    '<VTKFile type="UnstructuredGrid" byte_order="LittleEndian" compressor="vtkZLibDataCompressor">',
    '<UnstructuredGrid><Piece NumberOfPoints="4" NumberOfCells="1">',
    array('Points', 'Float32', vertices.slice(0, 12)),
    array(
      'U',
      'Float32',
      new Float32Array([3, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
    ),
    array('p', 'Float32', new Float32Array([0, 0, 0, 0.01])),
    array('pressure_Pa', 'Float32', new Float32Array([-2, -2, -2, 10])),
    array('types', 'UInt8', new Uint8Array([10])),
    array('connectivity', 'Int64', new BigInt64Array([0n, 1n, 2n, 3n])),
    array('offsets', 'Int64', new BigInt64Array([4n])),
    '</Piece></UnstructuredGrid></VTKFile>',
  ].join('\n')
  const grid = readVolume(new TextEncoder().encode(text))
  if (grid instanceof Error) throw grid
  expect(grid.boundary.length).toBe(12)
  expect(grid.fields.velocity?.range).toEqual({ min: 0, max: 5 })
  expect(grid.fields.displacement).toBeUndefined()
  expect(grid.fields.pressure?.range).toEqual({ min: -2, max: 10 })
  const cut = surfaceFor(grid, grid.fields.pressure!.values, {
    axis: 2,
    percent: 50,
  })
  for (const id of cut.triangles)
    if (id >= 4) expect(cut.values[id]).toBeCloseTo(4)
  expect(
    readVolume(new TextEncoder().encode(text.replace('pressure_Pa', 'unknown')))
  ).toBeInstanceOf(Error)
})
