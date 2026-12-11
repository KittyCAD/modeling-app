import {
  BufferGeometry,
  type Camera,
  Float32BufferAttribute,
  type Group,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  type Scene,
  type WebGLRenderer,
} from 'three'
import { describe, expect, it } from 'vitest'
import { sortFacesBeforeEachDraw } from '@src/clientSideScene/localRenderer/sortedFaceBatch'

// Three triangles facing +Z, one at each depth, in vertex order: z = 0, -10, -5.
function batch() {
  const geometry = new BufferGeometry()
  geometry.setAttribute(
    'position',
    new Float32BufferAttribute(
      [0, -10, -5].flatMap((z) => [0, 0, z, 1, 0, z, 0, 1, z]),
      3
    )
  )
  const mesh = new Mesh(
    geometry,
    new MeshBasicMaterial({ transparent: true, opacity: 0.5 })
  )
  sortFacesBeforeEachDraw(
    mesh,
    new Uint32Array([0, 3, 6]),
    new Uint32Array([3, 3, 3])
  )
  return mesh
}

function cameraAt(z: number) {
  const camera = new PerspectiveCamera()
  camera.position.set(0, 0, z)
  camera.lookAt(0, 0, -5)
  camera.updateMatrixWorld()
  return camera
}

function draw(mesh: Mesh, camera: Camera) {
  mesh.onBeforeRender(
    {} as WebGLRenderer,
    {} as Scene,
    camera,
    mesh.geometry,
    mesh.material as MeshBasicMaterial,
    {} as Group
  )
  return Array.from(mesh.geometry.index?.array ?? [])
}

describe('sortFacesBeforeEachDraw', () => {
  it('draws the faces in vertex order until the first sort', () => {
    const mesh = batch()
    expect(Array.from(mesh.geometry.index?.array ?? [])).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8,
    ])
  })

  it('draws the faces farthest from the camera first', () => {
    const mesh = batch()

    // From +Z: z = -10 is farthest, then -5, then 0.
    expect(draw(mesh, cameraAt(10))).toEqual([3, 4, 5, 6, 7, 8, 0, 1, 2])
    // From the other side the order flips.
    expect(draw(mesh, cameraAt(-20))).toEqual([0, 1, 2, 6, 7, 8, 3, 4, 5])
  })

  it('sorts again only when the camera moves', () => {
    const mesh = batch()
    const camera = cameraAt(10)
    draw(mesh, camera)
    const index = mesh.geometry.index
    const version = index?.version

    draw(mesh, camera)
    expect(index?.version).toBe(version)

    camera.position.z = 20
    camera.updateMatrixWorld()
    draw(mesh, camera)
    expect(index?.version).toBeGreaterThan(version ?? 0)
  })

  it('draws back and front sides in one pass, since the faces are sorted', () => {
    const mesh = batch()
    expect(mesh.material.forceSinglePass).toBe(true)
  })
})
