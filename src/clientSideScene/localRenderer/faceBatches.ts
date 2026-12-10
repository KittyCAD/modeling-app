import {
  type BufferAttribute,
  BufferGeometry,
  Color,
  InterleavedBuffer,
  InterleavedBufferAttribute,
  type Material,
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
  /** Materials owned by the draw objects, including tinted and transparent copies. */
  materialCopies: readonly Material[]
}

type VertexAttribute = BufferAttribute | InterleavedBufferAttribute

/**
 * Faces must have up-to-date world matrices: only faces already in world space
 * are batched.
 */
export function buildDrawnFaces(
  faces: readonly Mesh[],
  faceColors?: ReadonlyMap<string, string>
): DrawnFaces {
  const facesByMaterial = new Map<Material, number[]>()
  const unbatched: Mesh[] = []
  const materialCopies: Material[] = []
  const tintedMaterials = new Map<Material, Map<string, Material>>()
  const drawMaterial = (face: Mesh, material: Material) => {
    const id: unknown = face.userData.faceUuid
    const color = typeof id === 'string' ? faceColors?.get(id) : undefined
    if (
      color === undefined ||
      material.transparent ||
      !('color' in material) ||
      !(material.color instanceof Color)
    ) {
      return material
    }
    let byColor = tintedMaterials.get(material)
    if (!byColor) {
      byColor = new Map()
      tintedMaterials.set(material, byColor)
    }
    let tinted = byColor.get(color)
    if (!tinted) {
      // The clone retains the glTF shading, backface color, and face depth bias.
      const copy = material.clone()
      if (!('color' in copy) || !(copy.color instanceof Color)) {
        copy.dispose()
        return material
      }
      copy.color.set(color)
      byColor.set(color, copy)
      materialCopies.push(copy)
      tinted = copy
    }
    return tinted
  }
  faces.forEach((face, faceIndex) => {
    if (!canBatch(face)) {
      unbatched.push(face)
      return
    }
    const material = drawMaterial(face, face.material)
    const indices = facesByMaterial.get(material) ?? []
    indices.push(faceIndex)
    facesByMaterial.set(material, indices)
  })

  const batches = Array.from(facesByMaterial, ([material, indices]) => {
    if (material.transparent) {
      // Clone the original because transparent batches set material.forceSinglePass,
      // but that material can be used by unbatched faces.
      material = material.clone()
      materialCopies.push(material)
    }
    return createBatch(faces, indices, material)
  })
  // Copies, because the faces stay in the model, which isn't drawn.
  const copies = unbatched.map((face) => {
    const material = isArray(face.material)
      ? face.material
      : drawMaterial(face, face.material)
    const copy = new Mesh(face.geometry, material)
    copy.name = face.name
    copy.renderOrder = face.renderOrder
    copy.matrixAutoUpdate = false
    copy.matrix.copy(face.matrixWorld)
    return copy
  })
  return {
    faces,
    batches,
    unbatched,
    objects: [...batches, ...copies],
    materialCopies,
  }
}

/**
 * Frees the batches' geometry and the material copies. The unbatched copies
 * share their faces' geometry.
 */
export function disposeDrawnFaces(drawn: DrawnFaces) {
  for (const batch of drawn.batches) {
    batch.geometry.dispose()
  }
  for (const material of drawn.materialCopies) {
    material.dispose()
  }
}

// A batch copies faces' vertices as the engine exports them: positions and
// normals, interleaved in one buffer, in world space. Faces stored any other
// way are drawn on their own. So are curved transparent faces; see isCurved.
function canBatch(face: Mesh): face is Mesh<BufferGeometry, Material> {
  const { material } = face
  if (isArray(material)) {
    // Never happens in practice currently, this is for TS typing.
    return false
  }
  const { geometry } = face
  const { position, normal } = geometry.attributes
  if (
    Object.keys(geometry.attributes).length !== 2 ||
    !(position instanceof InterleavedBufferAttribute) ||
    !(normal instanceof InterleavedBufferAttribute) ||
    position.data !== normal.data ||
    position.data.stride !== 6 ||
    position.offset !== 0 ||
    normal.offset !== 3 ||
    geometry.index !== null ||
    !face.matrixWorld.equals(IDENTITY)
  ) {
    console.warn(
      '[LocalRenderer] Drawing a face on its own: it is not stored as exported, with positions and normals interleaved in world space.'
    )
    return false
  }
  return !(material.transparent && isCurved(normal))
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
    (sum, faceIndex) =>
      sum + faces[faceIndex].geometry.getAttribute('position').count,
    0
  )
  // Positions and normals, interleaved like the faces': 6 floats per vertex.
  const vertices = new Float32Array(vertexCount * 6)
  const faceIndices = new Uint32Array(vertexCount)
  const faceStarts = new Uint32Array(indices.length)
  const faceCounts = new Uint32Array(indices.length)
  let offset = 0
  for (const [i, faceIndex] of indices.entries()) {
    // Interleaved, so its array holds the face's positions and normals; see
    // canBatch.
    const position = faces[faceIndex].geometry.getAttribute('position')
    faceStarts[i] = offset
    faceCounts[i] = position.count
    vertices.set(position.array, offset * 6)
    faceIndices.fill(faceIndex, offset, offset + position.count)
    offset += position.count
  }

  const geometry = new BufferGeometry()
  const buffer = new InterleavedBuffer(vertices, 6)
  geometry.setAttribute(
    'position',
    new InterleavedBufferAttribute(buffer, 3, 0)
  )
  geometry.setAttribute('normal', new InterleavedBufferAttribute(buffer, 3, 3))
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

const IDENTITY = new Matrix4()
