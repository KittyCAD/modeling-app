import type { exportSketches } from '@src/lib/openCascade/sketchExport'
import type { buildBody } from '@src/lib/openCascade/geometry'

type Body = Exclude<ReturnType<typeof buildBody>, Error>

/** One mesh per solid and one indexed primitive per topological face, as in Zoo's visual export. */
export function exportModelGlb(
  solid: Body | undefined,
  sketch: Exclude<ReturnType<typeof exportSketches>, Error>
) {
  const brep = 'KITTYCAD_boundary_representation'
  const root = {
    asset: { version: '2.0' },
    extensionsUsed: [brep],
    extras: sketch.extras,
  }
  if (!solid)
    return encodeGlb(
      { ...root, scenes: [{}], scene: 0, extensions: { [brep]: sketch.brep } },
      []
    )
  const { mesh } = solid
  const positions = new Float32Array(mesh.positions.length)
  const normals = new Float32Array(mesh.normals.length)
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < positions.length; i += 3) {
    for (const [axis, source, sign] of [
      [0, 0, 1],
      [1, 2, 1],
      [2, 1, -1],
    ]) {
      positions[i + axis] = (sign * mesh.positions[i + source]) / 1000
      normals[i + axis] = sign * mesh.normals[i + source]
      min[axis] = Math.min(min[axis], positions[i + axis])
      max[axis] = Math.max(max[axis], positions[i + axis])
    }
  }
  const binLength =
    positions.byteLength + normals.byteLength + mesh.indices.byteLength
  const json = {
    ...root,
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, extensions: { [brep]: { solid: 0 } } }],
    extensions: {
      [brep]: {
        solids: [
          { mesh: 0, shells: [[0, 1]], extras: { KITTYCAD: { material: 0 } } },
        ],
        ...sketch.brep,
        shells: [{ faces: mesh.groups.map((_, i) => [i, 1]) }],
        faces: mesh.groups.map(({ info, orientation, loops }, i) => ({
          surface: [i, orientation],
          loops,
          extras: { KITTYCAD: { uuid: info.face_id } },
        })),
        surfaces: mesh.groups.map((group) => group.surface),
      },
    },
    materials: [
      {
        doubleSided: solid.surface,
        pbrMetallicRoughness: {
          baseColorFactor: [0.72, 0.72, 0.72, 1],
          metallicFactor: 0,
          roughnessFactor: 0.6,
        },
      },
    ],
    meshes: [
      {
        primitives: mesh.groups.map((_, i) => ({
          attributes: { POSITION: 0, NORMAL: 1 },
          indices: 2 + i,
          material: 0,
          extras: { KITTYCAD: { faceIndex: i } },
        })),
      },
    ],
    buffers: [{ byteLength: binLength }],
    bufferViews: [
      { buffer: 0, byteLength: positions.byteLength, target: 34962 },
      {
        buffer: 0,
        byteOffset: positions.byteLength,
        byteLength: normals.byteLength,
        target: 34962,
      },
      {
        buffer: 0,
        byteOffset: positions.byteLength + normals.byteLength,
        byteLength: mesh.indices.byteLength,
        target: 34963,
      },
    ],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: positions.length / 3,
        type: 'VEC3',
        min,
        max,
      },
      {
        bufferView: 1,
        componentType: 5126,
        count: normals.length / 3,
        type: 'VEC3',
      },
      ...mesh.groups.map(({ first, count }) => ({
        bufferView: 2,
        byteOffset: first * 4,
        componentType: 5125,
        count,
        type: 'SCALAR',
      })),
    ],
  }
  return encodeGlb(json, [positions, normals, mesh.indices])
}
function encodeGlb(json: object, arrays: (Float32Array | Uint32Array)[]) {
  const binLength = arrays.reduce((sum, array) => sum + array.byteLength, 0)
  // GLB 2.0 stores a 12-byte file header followed by JSON and BIN chunks.
  // Both chunks have 8-byte headers and start at four-byte boundaries.
  const descriptor = new TextEncoder().encode(JSON.stringify(json))
  const padded = Math.ceil(descriptor.length / 4) * 4
  const bytes = new Uint8Array(20 + padded + (binLength ? 8 + binLength : 0))
  const header = new DataView(bytes.buffer)
  const word = (offset: number, value: number) =>
    header.setUint32(offset, value, true)
  word(0, 0x46546c67)
  word(4, 2)
  word(8, bytes.length)
  word(12, padded)
  word(16, 0x4e4f534a)
  bytes.fill(32, 20, 20 + padded)
  bytes.set(descriptor, 20)
  if (!binLength) return bytes
  word(20 + padded, binLength)
  word(24 + padded, 0x004e4942)
  let offset = 28 + padded
  for (const array of arrays) {
    bytes.set(
      new Uint8Array(array.buffer, array.byteOffset, array.byteLength),
      offset
    )
    offset += array.byteLength
  }
  return bytes
}
