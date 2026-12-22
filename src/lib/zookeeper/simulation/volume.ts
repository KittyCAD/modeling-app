import { maxVolumeBytes } from '@src/lib/zookeeper/simulation/limits'
import { unzlibSync } from 'three/examples/jsm/libs/fflate.module.js'
import type { Field } from '@src/lib/zookeeper/simulation/run'
export type Range = { min: number; max: number }

type Triple = [number, number, number]
type Frame = { center: Triple; radius: number }
export type Surface = {
  xyz: Float32Array
  triangles: Uint32Array
  values: Float32Array
  frame: Frame
}
export type Volume = {
  points: Float32Array
  stride: number
  cells: Uint32Array
  boundary: Uint32Array
  fields: Partial<Record<Field, { values: Float32Array; range: Range }>>
  frame: Frame
}
export type Cut = { axis: number; percent: number }

function bytes(base64: string) {
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
}

// PyVista writes two adjacent base64 streams per array. Check both lengths
// before allocating or inflating any of the solver's blocks.
function inflate(encoded: string, expected: number) {
  const count = new DataView(bytes(encoded.slice(0, 8)).buffer).getUint32(
    0,
    true
  )
  if (!count || count > 32768) return new Error('Unsupported VTU block count')
  const split = 4 * Math.ceil(((count + 3) * 4) / 3)
  const header = new Uint32Array(bytes(encoded.slice(0, split)).buffer)
  const block = header[1],
    last = header[2] || block
  if (
    !block ||
    last > block ||
    header.length !== count + 3 ||
    (count - 1) * block + last !== expected
  )
    return new Error('Invalid VTU array length')
  const compressed = bytes(encoded.slice(split))
  const result = new Uint8Array(expected)
  let start = 0
  for (let i = 0; i < count; i++) {
    const end = start + header[3 + i]
    const out = result.subarray(i * block, (i + 1) * block)
    if (
      end > compressed.length ||
      unzlibSync(compressed.subarray(start, end), { out }).length !== out.length
    )
      return new Error('Incomplete VTU data')
    start = end
  }
  if (start !== compressed.length) return new Error('Invalid VTU block lengths')
  return result.buffer
}

export function readVolume(input: Uint8Array): Volume | Error {
  try {
    return decodeVolume(input)
  } catch {
    return new Error('Invalid compressed simulation data.')
  }
}

function decodeVolume(input: Uint8Array): Volume | Error {
  if (input.length > maxVolumeBytes)
    return new Error('This mesh exceeds the 64 MB viewer limit.')
  const xml = new TextDecoder().decode(input)
  const root = xml.match(/<VTKFile [^>]+>/)?.[0]
  const pieces = xml.match(/<Piece [^>]+>/g)
  if (
    !root?.includes('type="UnstructuredGrid"') ||
    !root.includes('byte_order="LittleEndian"') ||
    !root.includes('compressor="vtkZLibDataCompressor"') ||
    root.includes('header_type="UInt64"') ||
    pieces?.length !== 1
  )
    return new Error('Unsupported solver grid format.')
  const n = Number(pieces[0].match(/NumberOfPoints="(\d+)"/)?.[1])
  const m = Number(pieces[0].match(/NumberOfCells="(\d+)"/)?.[1])
  if (!n || !m || n > 650000 || m > 400000)
    return new Error('Unsupported solver grid size.')
  const arrays = new Map<string, { type: string; data: string }>()
  for (const match of xml.matchAll(/<DataArray\s+([^>]+)>\s*([^<]+)/g)) {
    const name = match[1].match(/\bName="([^"]+)"/)?.[1]
    const type = match[1].match(/\btype="([^"]+)"/)?.[1]
    if (name && type && match[1].includes('format="binary"'))
      arrays.set(name, { type, data: match[2].trim() })
  }
  // OpenFOAM also exports a vector named U, but it represents velocity.
  const flow = arrays.has('pressure_Pa')
  if (flow === arrays.has('S_Mises') || !arrays.has('U')) {
    return new Error('Missing or ambiguous solver fields.')
  }
  const get = (name: string, type: string, length: number) => {
    const a = arrays.get(name)
    if (!a || a.type !== type)
      return new Error('Unsupported VTU field: ' + name)
    return inflate(a.data, length)
  }
  const typesData = get('types', 'UInt8', m)
  if (typesData instanceof Error) return typesData
  const types = new Uint8Array(typesData)
  const stride = types[0] === 24 ? 10 : 4
  if (!types.every((t) => t === (stride === 10 ? 24 : 10)))
    return new Error('Only uniform tetrahedra are supported.')
  const offsetsData = get('offsets', 'Int64', 8 * m)
  if (offsetsData instanceof Error) return offsetsData
  const offsets = new BigInt64Array(offsetsData)
  if (!offsets.every((v, i) => Number(v) === (i + 1) * stride))
    return new Error('Invalid cell offsets')
  const indicesData = get('connectivity', 'Int64', 8 * stride * m)
  if (indicesData instanceof Error) return indicesData
  const indices = new BigInt64Array(indicesData)
  const cells = new Uint32Array(stride * m)
  for (let i = 0; i < indices.length; i++) {
    const id = Number(indices[i])
    if (id < 0 || id >= n) return new Error('Invalid node index')
    cells[i] = id
  }
  const pointsData = get('Points', 'Float32', 12 * n)
  if (pointsData instanceof Error) return pointsData
  const points = new Float32Array(pointsData)
  const dtype = flow ? 'Float32' : 'Float64'
  const Values = flow ? Float32Array : Float64Array
  const size = Values.BYTES_PER_ELEMENT * n
  const vectorData = get('U', dtype, 3 * size)
  if (vectorData instanceof Error) return vectorData
  const vector = new Values(vectorData)
  const scalarData = get(flow ? 'pressure_Pa' : 'S_Mises', dtype, size)
  if (scalarData instanceof Error) return scalarData
  const scalar = Float32Array.from(new Values(scalarData))
  if (!points.every(Number.isFinite) || !scalar.every(Number.isFinite))
    return new Error('Invalid solver values')
  const magnitude = new Float32Array(n)
  const center: Triple = [0, 0, 0]
  const low = [Infinity, Infinity, Infinity],
    high = [-Infinity, -Infinity, -Infinity]
  let radius = 0
  for (let i = 0; i < points.length; i++) {
    low[i % 3] = Math.min(low[i % 3], points[i])
    high[i % 3] = Math.max(high[i % 3], points[i])
  }
  for (let j = 0; j < 3; j++) center[j] = (low[j] + high[j]) / 2
  for (let i = 0; i < n; i++) {
    const j = i * 3
    magnitude[i] = Math.hypot(vector[j], vector[j + 1], vector[j + 2])
    radius = Math.max(
      radius,
      Math.hypot(
        points[j] - center[0],
        points[j + 1] - center[1],
        points[j + 2] - center[2]
      )
    )
  }
  const extent = (values: Float32Array) => {
    let min = Infinity,
      max = -Infinity
    for (const v of values) {
      min = Math.min(v, min)
      max = Math.max(v, max)
    }
    return { min, max }
  }
  if (
    !radius ||
    !magnitude.every(Number.isFinite) ||
    (!flow && scalar.some((x) => x < 0))
  )
    return new Error('Invalid simulation field')
  const a = { values: magnitude, range: extent(magnitude) }
  const b = { values: scalar, range: extent(scalar) }
  return {
    points,
    stride,
    cells,
    boundary: boundary(cells, stride),
    fields: flow
      ? { velocity: a, pressure: b }
      : { displacement: a, von_mises: b },
    frame: { center, radius },
  }
}

// VTK_QUADRATIC_TETRA faces, with three corner nodes followed by their edge midpoints.
const faces = [
  [0, 2, 1, 6, 5, 4],
  [0, 1, 3, 4, 8, 7],
  [1, 2, 3, 5, 9, 8],
  [2, 0, 3, 6, 7, 9],
]
export function boundary(cells: Uint32Array, stride: number) {
  const outside = new Map<string, number>()
  for (let i = 0; i < cells.length; i += stride) {
    for (let j = 0; j < faces.length; j++) {
      const face = faces[j]
      const key = [cells[i + face[0]], cells[i + face[1]], cells[i + face[2]]]
        .sort((a, b) => a - b)
        .join(',')
      if (!outside.delete(key)) outside.set(key, i + j)
    }
  }
  const triangles = new Uint32Array((stride === 4 ? 3 : 12) * outside.size)
  let index = 0
  for (const id of outside.values()) {
    const [a, b, c, ab, bc, ca] = faces[id % stride].map(
      (j) => cells[id - (id % stride) + j]
    )
    if (stride === 4) {
      triangles.set([a, b, c], index)
      index += 3
      continue
    }
    triangles.set([a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca], index)
    index += 12
  }
  return triangles
}

// Subdivide along the 4-9 diagonal of the central octahedron. Section
// samples are linear interpolations on these sub-tetrahedra, not new nodes.
const subcells = [
  [0, 4, 6, 7],
  [1, 5, 4, 8],
  [2, 6, 5, 9],
  [3, 7, 8, 9],
  [4, 9, 5, 6],
  [4, 9, 6, 7],
  [4, 9, 7, 8],
  [4, 9, 8, 5],
]

export function surfaceFor(
  volume: Volume,
  values: Float32Array,
  cut?: Cut
): Surface {
  const { points: xyz, stride, frame, boundary, cells } = volume
  const tets = stride === 4 ? [[0, 1, 2, 3]] : subcells
  if (!cut) return { xyz, values, triangles: boundary, frame }

  const axis = cut.axis
  let min = Infinity,
    max = -Infinity
  for (let i = axis; i < xyz.length; i += 3) {
    min = Math.min(min, xyz[i])
    max = Math.max(max, xyz[i])
  }
  const plane = min + (cut.percent * (max - min)) / 100
  const inside = (id: number) => xyz[3 * id + axis] <= plane
  const coords = Array.from(xyz)
  const result = Array.from(values)
  const triangles: number[] = []
  function cross(a: number, b: number) {
    const t =
      (plane - xyz[3 * a + axis]) / (xyz[3 * b + axis] - xyz[3 * a + axis])
    for (let i = 0; i < 3; i++)
      coords.push(xyz[a * 3 + i] + (xyz[b * 3 + i] - xyz[a * 3 + i]) * t)
    return result.push(values[a] + (values[b] - values[a]) * t) - 1
  }
  function polygon(p: number[]) {
    if (p.length >= 3) triangles.push(p[0], p[1], p[2])
    if (p.length === 4) triangles.push(p[0], p[2], p[3])
  }
  for (let i = 0; i < boundary.length; i += 3) {
    const p: number[] = []
    for (let j = 0; j < 3; j++) {
      const a = boundary[i + j],
        b = boundary[i + ((j + 1) % 3)]
      if (inside(a)) p.push(a)
      if (inside(a) !== inside(b)) p.push(cross(a, b))
    }
    polygon(p)
  }
  for (let i = 0; i < cells.length; i += stride) {
    let keep = 0
    for (let j = 0; j < stride; j++) if (inside(cells[i + j])) keep++
    if (!keep || keep === stride) continue
    for (const tet of tets) {
      const inNodes: number[] = [],
        outNodes: number[] = []
      for (const j of tet) {
        const id = cells[i + j]
        if (inside(id)) inNodes.push(id)
        else outNodes.push(id)
      }
      if (!inNodes.length || !outNodes.length) continue
      if (inNodes.length === 2) {
        const [a, b] = inNodes,
          [c, d] = outNodes
        polygon([cross(a, c), cross(a, d), cross(b, d), cross(b, c)])
      } else {
        const [single, others] =
          inNodes.length === 1 ? [inNodes, outNodes] : [outNodes, inNodes]
        polygon(others.map((other) => cross(single[0], other)))
      }
    }
  }
  return {
    xyz: Float32Array.from(coords),
    values: Float32Array.from(result),
    triangles: Uint32Array.from(triangles),
    frame,
  }
}
