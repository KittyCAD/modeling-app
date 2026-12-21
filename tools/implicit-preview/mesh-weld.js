import { BufferAttribute, BufferGeometry } from 'three'

// Match mergeVertices(..., 1e-6) for a position-only mesh in metres.
const quantize = (value) => Math.trunc(value * 1e6 + 0.5)

export function weldMeshPositions(positions) {
  const vertexCount = positions.length / 3
  const size = 2 ** Math.ceil(Math.log2(Math.max(1, vertexCount * 2)))
  const mask = size - 1
  const buckets = new Uint32Array(size)
  const remap = new Uint32Array(vertexCount)
  const compact = new Float32Array(positions.length)
  let unique = 0

  for (let i = 0; i < vertexCount; i++) {
    const at = i * 3
    const x = quantize(positions[at])
    const y = quantize(positions[at + 1])
    const z = quantize(positions[at + 2])
    const hash =
      Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)
    let bucket = (hash ^ (hash >>> 16)) & mask
    while (buckets[bucket]) {
      const at = (buckets[bucket] - 1) * 3
      if (
        x === quantize(compact[at]) &&
        y === quantize(compact[at + 1]) &&
        z === quantize(compact[at + 2])
      )
        break
      bucket = (bucket + 1) & mask
    }
    if (!buckets[bucket]) {
      const dst = unique * 3
      compact[dst] = positions[at]
      compact[dst + 1] = positions[at + 1]
      compact[dst + 2] = positions[at + 2]
      buckets[bucket] = ++unique
    }
    remap[i] = buckets[bucket] - 1
  }

  const vertices = new BufferAttribute(compact.slice(0, unique * 3), 3)
  const indices = unique <= 65535 ? new Uint16Array(remap) : remap
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', vertices)
  geometry.setIndex(new BufferAttribute(indices, 1))
  return geometry
}
