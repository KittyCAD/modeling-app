import {
  type BufferAttribute,
  BufferGeometry,
  Float32BufferAttribute,
  type InterleavedBufferAttribute,
  type Material,
  Matrix3,
  Matrix4,
  Mesh,
  Uint32BufferAttribute,
  Vector3,
} from 'three'
import { isArray } from '@src/lib/utils'
import { sortFacesBeforeEachDraw } from '@src/clientSideScene/localRenderer/sortedFaceBatch'

/** The vertex attribute of a batch that holds each vertex's faceIndex. */
export const FACE_INDEX_ATTRIBUTE = 'faceIndex'

/**
 * How the model's faces are drawn. The glTF loader makes a mesh for each face,
 * and drawing thousands of meshes costs far more than their triangles do:
 * three.js and WebGPU do work for every draw. So faces that share a material
 * are merged into one mesh, a batch. A batch of transparent faces sorts them
 * before each draw; see sortFacesBeforeEachDraw. The face meshes aren't drawn,
 * but picking, highlighting and selection still use them.
 */
export type DrawnFaces = {
  /** Every face. A face's index in this list is its faceIndex. */
  faces: readonly Mesh[]
  /** One mesh for each material, which draws all the faces that use it. */
  batches: readonly Mesh[]
  /** Faces that can't be merged, so they're drawn on their own. */
  unbatched: readonly Mesh[]
  /** What draws the faces: the batches and a copy of each unbatched face. */
  objects: readonly Mesh[]
}

type VertexAttribute = BufferAttribute | InterleavedBufferAttribute

/** Faces must have up-to-date world matrices, which are merged into the batches. */
export function buildDrawnFaces(faces: readonly Mesh[]): DrawnFaces {
  const facesByMaterial = new Map<Material, number[]>()
  const unbatched: Mesh[] = []
  faces.forEach((face, faceIndex) => {
    const { material } = face
    if (!canBatch(face) || isArray(material)) {
      unbatched.push(face)
      return
    }
    const indices = facesByMaterial.get(material) ?? []
    indices.push(faceIndex)
    facesByMaterial.set(material, indices)
  })

  const batches = Array.from(facesByMaterial, ([material, indices]) =>
    createBatch(faces, indices, material)
  )
  // Copies, because the faces stay in the model, which isn't drawn.
  const copies = unbatched.map((face) => {
    const copy = new Mesh(face.geometry, face.material)
    copy.name = face.name
    copy.renderOrder = face.renderOrder
    copy.matrixAutoUpdate = false
    copy.matrix.copy(face.matrixWorld)
    return copy
  })
  return { faces, batches, unbatched, objects: [...batches, ...copies] }
}

/** Frees the batches' geometry. The unbatched copies share their faces'. */
export function disposeDrawnFaces(drawn: DrawnFaces) {
  for (const batch of drawn.batches) batch.geometry.dispose()
}

// A batch keeps only positions and normals, so faces with other attributes
// are drawn on their own.
function canBatch(face: Mesh) {
  const { geometry, material } = face
  if (isArray(material) || !face.visible) return false
  const names = Object.keys(geometry.attributes)
  return (
    names.length === 2 &&
    isVector3(geometry.getAttribute('position')) &&
    isVector3(geometry.getAttribute('normal')) &&
    geometry.groups.length === 0 &&
    Object.keys(geometry.morphAttributes).length === 0
  )
}

function isVector3(attribute: VertexAttribute | undefined) {
  return attribute?.itemSize === 3 && !attribute.normalized
}

function createBatch(
  faces: readonly Mesh[],
  indices: readonly number[],
  material: Material
) {
  const vertexCount = indices.reduce(
    (sum, faceIndex) => sum + drawnVertexCount(faces[faceIndex].geometry),
    0
  )
  const positions = new Float32Array(vertexCount * 3)
  const normals = new Float32Array(vertexCount * 3)
  const faceIndices = new Uint32Array(vertexCount)
  const vertex = new Vector3()
  const normalMatrix = new Matrix3()
  const faceStarts = new Uint32Array(indices.length)
  const faceCounts = new Uint32Array(indices.length)
  let offset = 0
  for (const [i, faceIndex] of indices.entries()) {
    const face = faces[faceIndex]
    const { geometry } = face
    const position = geometry.getAttribute('position')
    const normal = geometry.getAttribute('normal')
    const index = geometry.index
    const count = drawnVertexCount(geometry)
    faceStarts[i] = offset
    faceCounts[i] = count
    const transform = face.matrixWorld.equals(IDENTITY)
      ? null
      : face.matrixWorld
    const positionArray = plainArray(position)
    const normalArray = plainArray(normal)
    if (!transform && !index && positionArray && normalArray) {
      // The usual case: the face is in world space, in plain arrays.
      positions.set(positionArray.subarray(0, count * 3), offset * 3)
      normals.set(normalArray.subarray(0, count * 3), offset * 3)
      faceIndices.fill(faceIndex, offset, offset + count)
      offset += count
      continue
    }
    if (transform) normalMatrix.getNormalMatrix(transform)
    for (let i = 0; i < count; i++) {
      const source = index ? index.getX(i) : i
      vertex.fromBufferAttribute(position, source)
      if (transform) vertex.applyMatrix4(transform)
      vertex.toArray(positions, (offset + i) * 3)
      vertex.fromBufferAttribute(normal, source)
      if (transform) vertex.applyNormalMatrix(normalMatrix)
      vertex.toArray(normals, (offset + i) * 3)
    }
    faceIndices.fill(faceIndex, offset, offset + count)
    offset += count
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3))
  geometry.setAttribute(
    FACE_INDEX_ATTRIBUTE,
    new Uint32BufferAttribute(faceIndices, 1)
  )
  const batch = new Mesh(geometry, material)
  batch.name = 'face_batch'
  batch.renderOrder = faces[indices[0]].renderOrder
  batch.matrixAutoUpdate = false
  if (material.transparent) {
    sortFacesBeforeEachDraw(batch, faceStarts, faceCounts)
  }
  return batch
}

/** Batches aren't indexed, so an indexed face adds a vertex for each index. */
function drawnVertexCount(geometry: BufferGeometry) {
  return geometry.index?.count ?? geometry.getAttribute('position').count
}

/** The attribute's own array, unless it's interleaved or not 32-bit floats. */
function plainArray(attribute: VertexAttribute) {
  return 'isBufferAttribute' in attribute &&
    attribute.array instanceof Float32Array
    ? attribute.array
    : null
}

const IDENTITY = new Matrix4()
