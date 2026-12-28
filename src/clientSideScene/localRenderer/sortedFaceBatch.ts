import {
  Box3,
  type Camera,
  Matrix4,
  type Mesh,
  Uint32BufferAttribute,
  Vector3,
} from 'three'

/**
 * Transparent faces blend correctly only when they're drawn back to front.
 * three.js sorts meshes for that, but a batch of transparent faces is a single
 * mesh. So before each draw, the batch reorders its index buffer to draw its
 * faces in the order three.js would draw them as separate meshes: by the depth
 * of the center of each face's bounds. Faces in different batches can't
 * interleave, though: three.js sorts each batch as one mesh. So where faces
 * with different materials overlap, they can blend slightly differently than
 * if each face were drawn as its own mesh.
 *
 * It changes the batch's material, so the batch needs its own copy, and its
 * faces must be flat.
 *
 * @param faceStarts - The first vertex of each face in the batch.
 * @param faceCounts - The number of vertices of each face in the batch.
 */
export function sortFacesBeforeEachDraw(
  batch: Mesh,
  faceStarts: Uint32Array,
  faceCounts: Uint32Array
) {
  const positions = batch.geometry.getAttribute('position')
  const faceCount = faceStarts.length
  const centers = new Float32Array(faceCount * 3)
  const bounds = new Box3()
  const point = new Vector3()
  for (let face = 0; face < faceCount; face++) {
    bounds.makeEmpty()
    const end = faceStarts[face] + faceCounts[face]
    for (let vertex = faceStarts[face]; vertex < end; vertex++) {
      bounds.expandByPoint(point.fromBufferAttribute(positions, vertex))
    }
    bounds.getCenter(point).toArray(centers, face * 3)
  }

  // In vertex order until the first sort: the picker draws the batch too.
  const index = new Uint32BufferAttribute(
    Uint32Array.from({ length: positions.count }, (_, vertex) => vertex),
    1
  )
  batch.geometry.setIndex(index)
  // The sort orders the faces, and each flat face shows the camera one side,
  // so three.js needn't draw back sides and front sides in separate passes.
  for (const material of [batch.material].flat()) {
    material.forceSinglePass = true
  }

  const order = new Uint32Array(faceCount)
  const depths = new Float32Array(faceCount)
  const sortedFor = new Matrix4()
  let sorted = false
  batch.onBeforeRender = (_renderer, _scene, camera: Camera) => {
    // The camera is the only thing that moves.
    if (sorted && sortedFor.equals(camera.matrixWorld)) {
      return
    }
    sorted = true
    sortedFor.copy(camera.matrixWorld)
    // The camera looks down its -Z axis.
    const [, , , , , , , , zx, zy, zz, , eyeX, eyeY, eyeZ] =
      camera.matrixWorld.elements
    for (let face = 0; face < faceCount; face++) {
      depths[face] = -(
        (centers[face * 3] - eyeX) * zx +
        (centers[face * 3 + 1] - eyeY) * zy +
        (centers[face * 3 + 2] - eyeZ) * zz
      )
      order[face] = face
    }
    // Farthest first. Like three.js, ties keep their order.
    order.sort((a, b) => depths[b] - depths[a] || a - b)
    const indices = index.array
    let next = 0
    for (const face of order) {
      const end = faceStarts[face] + faceCounts[face]
      for (let vertex = faceStarts[face]; vertex < end; vertex++) {
        indices[next++] = vertex
      }
    }
    index.needsUpdate = true
  }
}
