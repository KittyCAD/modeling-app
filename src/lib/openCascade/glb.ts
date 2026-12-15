import { Color, SRGBColorSpace } from 'three'
import type { exportSketches } from '@src/lib/openCascade/sketchExport'
import type { Body } from '@src/lib/openCascade/geometry'
import { emptyBoundaryRepresentation } from '@src/lib/openCascade/edgeTopology'

/** OCCT meshes have local indices. GLB shares a single boundary table across all bodies and sketches. */
export function collectBoundaries(bodies: Body[]) {
  const brep = emptyBoundaryRepresentation()
  const groups = bodies.map(({ mesh }) => {
    const source = mesh.topology.brep
    const vertex = brep.vertices.length,
      curve = brep.curves3D.length,
      edge = brep.edges.length,
      loop = brep.loops.length
    for (const v of source.vertices) brep.vertices.push(v)
    for (const c of source.curves3D) brep.curves3D.push(c)
    for (const e of source.edges) {
      const ref: [number, number] = [curve + e.curve[0], e.curve[1]]
      brep.edges.push(
        e.closed
          ? { ...e, curve: ref }
          : { ...e, curve: ref, start: e.start + vertex, end: e.end + vertex }
      )
    }
    for (const l of source.loops)
      brep.loops.push({ edges: l.edges.map(([i, sign]) => [edge + i, sign]) })
    return mesh.groups.map((g) => ({
      ...g,
      loops: g.loops.map(([i, sign]) => [loop + i, sign]),
    }))
  })
  return { brep, groups }
}

export function exportModelGlb(
  bodies: Body[],
  groups: ReturnType<typeof collectBoundaries>['groups'],
  sketch: Exclude<ReturnType<typeof exportSketches>, Error>
) {
  const brep = 'KITTYCAD_boundary_representation'
  const root = {
    asset: { version: '2.0' },
    extensionsUsed: [brep],
    extras: sketch.extras,
    scene: 0,
  }
  if (!bodies.length)
    return encodeGlb(
      { ...root, scenes: [{}], extensions: { [brep]: sketch.brep } },
      []
    )
  let offset = 0,
    firstFace = 0,
    firstAccessor = 0
  const parts = bodies.map((body, index) => {
    const part = meshData(body, index * 3, offset)
    const primitives = body.mesh.groups.map((_, i) => ({
      attributes: { POSITION: firstAccessor, NORMAL: firstAccessor + 1 },
      indices: firstAccessor + 2 + i,
      material: index,
      extras: { KITTYCAD: { faceIndex: firstFace + i } },
    }))
    const shell = { faces: primitives.map((_, i) => [firstFace + i, 1]) }
    firstFace += primitives.length
    firstAccessor += part.accessors.length
    for (const array of part.arrays) offset += array.byteLength
    return { ...part, shell, primitives }
  })
  const faces = groups.flat()
  const json = {
    ...root,
    scenes: [{ nodes: parts.map((_, i) => i) }],
    nodes: parts.map((_, i) => ({
      mesh: i,
      extensions: { [brep]: { solid: i } },
    })),
    extensions: {
      [brep]: {
        ...sketch.brep,
        solids: parts.map((_, i) => ({
          mesh: i,
          shells: [[i, 1]],
          extras: { KITTYCAD: { material: i } },
        })),
        shells: parts.map((p) => p.shell),
        faces: faces.map(({ info, orientation, loops }, i) => ({
          surface: [i, orientation],
          loops,
          extras: { KITTYCAD: { uuid: info.face_id } },
        })),
        surfaces: faces.map((g) => g.surface),
      },
    },
    materials: bodies.map(({ surface, material }) => {
      const c = material?.color
      const back = material?.backface_color
      const rgb = c
        ? new Color().setRGB(c.r, c.g, c.b, SRGBColorSpace).toArray()
        : [0.72, 0.72, 0.72]
      return {
        doubleSided: surface,
        extras: back
          ? {
              KITTYCAD: {
                backfaceColor: new Color()
                  .setRGB(back.r, back.g, back.b, SRGBColorSpace)
                  .toArray(),
              },
            }
          : undefined,
        alphaMode: c && c.a < 1 ? 'BLEND' : 'OPAQUE',
        pbrMetallicRoughness: {
          baseColorFactor: [...rgb, c?.a ?? 1],
          metallicFactor: material?.metalness ?? 0,
          roughnessFactor: material?.roughness ?? 0.6,
        },
      }
    }),
    meshes: parts.map(({ primitives }) => ({ primitives })),
    buffers: [{ byteLength: offset }],
    bufferViews: parts.flatMap((p) => p.bufferViews),
    accessors: parts.flatMap((p) => p.accessors),
  }
  return encodeGlb(
    json,
    parts.flatMap((p) => p.arrays)
  )
}
function meshData(solid: Body, view: number, offset: number) {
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
  return {
    arrays: [positions, normals, mesh.indices],
    bufferViews: [
      {
        buffer: 0,
        byteOffset: offset,
        byteLength: positions.byteLength,
        target: 34962,
      },
      {
        buffer: 0,
        byteOffset: offset + positions.byteLength,
        byteLength: normals.byteLength,
        target: 34962,
      },
      {
        buffer: 0,
        byteOffset: offset + positions.byteLength + normals.byteLength,
        byteLength: mesh.indices.byteLength,
        target: 34963,
      },
    ],
    accessors: [
      {
        bufferView: view,
        componentType: 5126,
        count: positions.length / 3,
        type: 'VEC3',
        min,
        max,
      },
      {
        bufferView: view + 1,
        componentType: 5126,
        count: normals.length / 3,
        type: 'VEC3',
      },
      ...mesh.groups.map(({ first, count }) => ({
        bufferView: view + 2,
        byteOffset: first * 4,
        componentType: 5125,
        count,
        type: 'SCALAR',
      })),
    ],
  }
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
