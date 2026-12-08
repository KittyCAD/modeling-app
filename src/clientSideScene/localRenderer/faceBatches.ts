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
  batches: readonly Mesh<BufferGeometry, Material>[]
  /** Faces that can't be merged, so they're drawn on their own. */
  unbatched: readonly Mesh[]
  /** What draws the faces: the batches and a copy of each unbatched face. */
  objects: readonly Mesh[]
}

type VertexAttribute = BufferAttribute | InterleavedBufferAttribute

/** Materials that batches have their own copies of, to dispose with them. */
const copiedMaterials = new WeakSet<Material>()

/** Faces must have up-to-date world matrices, which are merged into the batches. */
export function buildDrawnFaces(faces: readonly Mesh[]): DrawnFaces {
  const facesByMaterial = new Map<Material, number[]>()
  const unbatched: Mesh[] = []
  faces.forEach((face, faceIndex) => {
    if (!canBatch(face)) {
      unbatched.push(face)
      return
    }
    const { material } = face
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

/**
 * Frees the batches' geometry, and the materials they have their own copies of.
 * The unbatched copies share their faces'.
 */
export function disposeDrawnFaces(drawn: DrawnFaces) {
  for (const batch of drawn.batches) {
    batch.geometry.dispose()
    if (copiedMaterials.has(batch.material)) {
      batch.material.dispose()
    }
  }
}

/**
 * Frees the GPU resources three.js kept from drawing each face on its own,
 * before the faces were merged:
 * - A batched face's own vertex buffers, which duplicate its vertices in the
 *   batch. The batch keeps its buffers.
 * - Every face mesh's render state, since the face meshes themselves are no
 *   longer drawn.
 * Only the GPU copies are freed. The faces keep their vertices for picking and
 * highlights, and a face that's highlighted uploads them again.
 */
export function freeIndividualFaceResources(drawn: DrawnFaces) {
  const unbatched = new Set(drawn.unbatched)
  for (const face of drawn.faces) {
    // Copies of the unbatched faces still draw their geometry.
    if (!unbatched.has(face)) {
      face.geometry.dispose()
    }
    // Disposing a mesh frees its render state.
    face.dispatchEvent({ type: 'dispose' })
  }
}

// A batch has positions and normals and nothing else, so faces without normals
// or with other attributes are drawn on their own. So are curved transparent
// faces; see isCurved.
function canBatch(face: Mesh): face is Mesh<BufferGeometry, Material> {
  const { material } = face
  if (isArray(material)) {
    // Never happens in practice currently, this is for TS typing.
    return false
  }
  const { attributes } = face.geometry
  if (Object.keys(attributes).length !== 2 || !attributes.normal) {
    console.warn(
      '[LocalRenderer] Drawing a face on its own: batches have only positions and normals, but it has',
      Object.keys(attributes)
    )
    return false
  }
  return !(material.transparent && isCurved(attributes.normal))
}

/**
 * A batch of transparent faces is sorted face by face and drawn in one pass.
 * That works for flat faces, which each show the camera one side. A curved face can
 * show both, so it's drawn on its own: three.js then draws its back side first,
 * in a pass of its own.
 */
function isCurved(normal: VertexAttribute) {
  const first = new Vector3().fromBufferAttribute(normal, 0)
  const other = new Vector3()
  for (let i = 1; i < normal.count; i++) {
    // Normals within about a degree of each other count as the same.
    if (other.fromBufferAttribute(normal, i).dot(first) < 0.9999) {
      return true
    }
  }
  return false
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
    if (transform) {
      normalMatrix.getNormalMatrix(transform)
    }
    for (let i = 0; i < count; i++) {
      const source = index ? index.getX(i) : i
      vertex.fromBufferAttribute(position, source)
      if (transform) {
        vertex.applyMatrix4(transform)
      }
      vertex.toArray(positions, (offset + i) * 3)
      vertex.fromBufferAttribute(normal, source)
      if (transform) {
        vertex.applyNormalMatrix(normalMatrix)
      }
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
  // Sorting a transparent batch changes how its material draws, and unbatched
  // faces may share that material, so the batch gets its own copy.
  const batchMaterial = material.transparent ? material.clone() : material
  if (batchMaterial !== material) {
    copiedMaterials.add(batchMaterial)
  }
  const batch = new Mesh(geometry, batchMaterial)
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
