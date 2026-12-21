import {
  defaultAppearance,
  studioFinish,
  type Appearance,
} from '@src/lib/studio/appearance'
import { Matrix3, type Mesh, NormalBlending, Texture, Vector3 } from 'three'
import {
  MeshPhysicalNodeMaterial,
  MeshStandardNodeMaterial,
  Node,
} from 'three/webgpu'

// Match the storage buffer layouts in the Studio compute shader (float counts).
const TRIANGLE = 24
const NODE = 8
const FINISH = 8
const MAX_DEPTH = 39 // Keep traversal within the shader's 48-entry stack.
const BINS = 12
const EMPTY = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]

function extend(box: Float32Array, data: Float32Array, start = 0) {
  for (let i = 0; i < 3; i++) {
    box[i] = Math.min(box[i], data[start + i])
    box[i + 3] = Math.max(box[i + 3], data[start + i + 3])
  }
}

function area(box: Float32Array) {
  const x = box[3] - box[0]
  const y = box[4] - box[1]
  const z = box[5] - box[2]
  return x * y + x * z + y * z
}

/** Pack a world-space triangle hierarchy, or decline the whole frame for raster export. */
export function buildBVH(
  meshes: readonly Mesh[],
  maxBytes: number,
  preset: Appearance['material'] = defaultAppearance.material
) {
  // Bound CPU scratch memory even if the adapter allows much larger buffers.
  const limit = Math.min(maxBytes, 128 * 1024 * 1024)
  if (
    !meshes.length ||
    !Number.isFinite(limit) ||
    meshes.length * FINISH * 4 > limit
  )
    return
  const materials = new Float32Array(meshes.length * FINISH)
  let count = 0
  for (const [i, { geometry, material }] of meshes.entries()) {
    const { position, normal } = geometry.attributes
    const vertices = (geometry.index ?? position)?.count
    if (
      !vertices ||
      vertices % 3 ||
      !position ||
      !normal ||
      normal.count !== position.count ||
      geometry.groups.length ||
      geometry.drawRange.start !== 0 ||
      geometry.drawRange.count < vertices ||
      !(material instanceof MeshStandardNodeMaterial) ||
      material instanceof MeshPhysicalNodeMaterial ||
      !(material.opacity >= 0 && material.opacity <= 1) ||
      (!material.transparent && material.opacity !== 1) ||
      material.blending !== NormalBlending ||
      material.alphaTest > 0 ||
      material.alphaHash ||
      material.vertexColors ||
      material.emissive.getHex() !== 0 ||
      Object.values(material).some(
        (value) => value instanceof Texture || value instanceof Node
      )
    )
      return
    count += vertices / 3
    const {
      color: { r, g, b },
      opacity,
      roughness,
      metalness,
    } = studioFinish(material, preset)
    materials.set([r, g, b, opacity, roughness, metalness], i * FINISH)
  }
  // Even a full binary tree takes fewer bytes per triangle than the triangles.
  if (count * TRIANGLE * 4 > limit) return
  const triangles = new Float32Array(count * TRIANGLE)
  const bounds = new Float32Array(count * 6)
  const centers = new Float32Array(count * 3)
  const ids = new Uint32Array(count)
  const p = [new Vector3(), new Vector3(), new Vector3()]
  const normalMatrix = new Matrix3()
  const n = new Vector3()
  let t = 0
  for (const [materialIndex, { geometry, matrix }] of meshes.entries()) {
    normalMatrix.getNormalMatrix(matrix)
    const flip = matrix.determinant() < 0
    const { position, normal } = geometry.attributes
    const index = geometry.index
    for (let i = 0; i < (index ?? position).count; i += 3, t++) {
      const offset = TRIANGLE * t
      ids[t] = t
      // Store A, B-A, C-A and three vertex normals, preserving winding under reflection.
      for (let j = 0; j < 3; j++) {
        const a = i + (flip && j ? 3 - j : j)
        const v = index ? index.getX(a) : a
        p[j].fromBufferAttribute(position, v).applyMatrix4(matrix)
        n.fromBufferAttribute(normal, v)
          .applyNormalMatrix(normalMatrix)
          .toArray(triangles, offset + 12 + j * 4)
      }
      for (let j = 0; j < 3; j++) {
        const a = p[0].getComponent(j)
        const b = p[1].getComponent(j)
        const c = p[2].getComponent(j)
        if (!Number.isFinite(a + b + c)) return
        bounds[6 * t + j] = Math.min(a, b, c)
        bounds[6 * t + j + 3] = Math.max(a, b, c)
        centers[3 * t + j] = (a + b + c) / 3
        triangles[offset + j] = a
        triangles[offset + j + 4] = b - a
        triangles[offset + j + 8] = c - a
      }
      triangles[offset + 3] = materialIndex
    }
  }

  const tree = partition(ids, bounds, centers)
  // Move each cycle in place instead of allocating a second triangle buffer.
  const saved = new Float32Array(TRIANGLE)
  for (let i = 0; i < count; i++) {
    if (ids[i] === i) continue
    saved.set(triangles.subarray(i * TRIANGLE, (i + 1) * TRIANGLE))
    let to = i
    while (ids[to] !== i) {
      const from = ids[to]
      triangles.copyWithin(
        to * TRIANGLE,
        from * TRIANGLE,
        (from + 1) * TRIANGLE
      )
      ids[to] = to
      to = from
    }
    triangles.set(saved, to * TRIANGLE)
    ids[to] = to
  }
  return { ...tree, triangles, materials }
}

// Binned surface area heuristic. Reuse scratch storage across all nodes.
function partition(
  ids: Uint32Array,
  bounds: Float32Array,
  centers: Float32Array
) {
  const nodes = new Float32Array((2 * ids.length - 1) * NODE)
  const bins = Array.from({ length: BINS }, () => new Float32Array(6))
  const sizes = new Uint32Array(BINS)
  const rightCost = new Float64Array(BINS)
  const range = new Float32Array(6)
  const box = new Float32Array(6)
  let next = 1
  let minY = 0
  let span = 0
  function build(node: number, begin: number, end: number, depth: number) {
    range.set(EMPTY)
    box.set(EMPTY)
    for (let i = begin; i < end; i++) {
      const id = ids[i]
      extend(box, bounds, 6 * id)
      for (let j = 0; j < 3; j++) {
        const c = centers[id * 3 + j]
        range[j] = Math.min(range[j], c)
        range[j + 3] = Math.max(range[j + 3], c)
      }
    }
    if (node === 0) {
      minY = box[1]
      span = Math.max(box[3] - box[0], box[4] - box[1], box[5] - box[2])
    }
    // Allow for rounding in the GPU's edge reconstruction and slab tests.
    const pad = 1e-6 * span
    const offset = NODE * node
    for (let j = 0; j < 3; j++) {
      nodes[offset + j] = box[j] - pad
      nodes[offset + j + 4] = box[j + 3] + pad
    }
    const length = end - begin
    let best = length > 8 ? Infinity : area(box) * (length - 1)
    let axis = -1
    let split = 0
    if (length > 4 && depth < MAX_DEPTH) {
      for (let j = 0; j < 3; j++) {
        const lo = range[j]
        if (range[j + 3] <= lo) continue
        const scale = BINS / (range[j + 3] - lo)
        sizes.fill(0)
        for (const bin of bins) bin.set(EMPTY)
        for (let i = begin; i < end; i++) {
          const id = ids[i]
          const k = Math.min(
            BINS - 1,
            Math.floor((centers[id * 3 + j] - lo) * scale)
          )
          sizes[k]++
          extend(bins[k], bounds, 6 * id)
        }
        box.set(EMPTY)
        let size = 0
        for (let k = BINS - 1; k > 0; k--) {
          extend(box, bins[k])
          size += sizes[k]
          rightCost[k] = area(box) * size
        }
        box.set(EMPTY)
        size = 0
        for (let k = 0; k < BINS - 1; k++) {
          extend(box, bins[k])
          size += sizes[k]
          const cost = area(box) * size + rightCost[k + 1]
          if (cost < best) {
            best = cost
            axis = j
            split = lo + (k + 1) / scale
          }
        }
      }
    }
    let mid = begin
    if (axis >= 0) {
      for (let i = begin; i < end; i++) {
        const id = ids[i]
        if (centers[3 * id + axis] < split) {
          ids[i] = ids[mid]
          ids[mid++] = id
        }
      }
    }
    if ((mid === end || mid === begin) && length > 8 && depth < MAX_DEPTH) {
      mid = begin + Math.floor(length / 2)
    }
    if (mid === begin || mid === end) {
      nodes[offset + 3] = begin
      nodes[offset + 7] = length
      return
    }
    // A zero count indicates adjacent child nodes instead of a run of triangles.
    const left = next
    next += 2
    nodes[offset + 3] = left
    build(left, begin, mid, depth + 1)
    build(left + 1, mid, end, depth + 1)
  }
  build(0, 0, ids.length, 0)
  return { nodes: nodes.subarray(0, next * NODE), minY, span }
}
