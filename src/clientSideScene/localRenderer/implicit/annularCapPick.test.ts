import { OrthographicCamera, Vector3, WebGPUCoordinateSystem } from 'three'
import { expect, it } from 'vitest'
import { implicitAnnularCapAtPixel } from '@src/clientSideScene/localRenderer/implicit/annularCapPick'
import type { ImplicitAnnularCaps } from '@src/lib/engineConnection/implicitTransport'

class ReversedCamera extends OrthographicCamera {
  override get reversedDepth() {
    return true
  }
}

const disc: ImplicitAnnularCaps = {
  body_id: 'disc',
  inner_radius_mm: 92,
  outer_radius_mm: 152,
  caps: [
    { face_id: 'front', center_mm: [0, 52, 0], outward: [0, -1, 0] },
    { face_id: 'rear', center_mm: [0, 61, 0], outward: [0, 1, 0] },
  ],
}

function pick(x: number, eye: [number, number], aim: [number, number]) {
  const camera = new ReversedCamera(-0.2, 0.2, 0.2, -0.2, 0.001, 1)
  camera.coordinateSystem = WebGPUCoordinateSystem
  camera.position.set(eye[0] / 1000, 0, -eye[1] / 1000)
  camera.lookAt(aim[0] / 1000, 0, -aim[1] / 1000)
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()
  const projected = new Vector3(x / 1000, 0, -aim[1] / 1000).project(camera)
  return implicitAnnularCapAtPixel(camera, [projected.x, projected.y], disc)
}

it('identifies only the exposed entry cap away from seams and the bore', () => {
  expect(pick(120, [0, 200], [0, 0])).toBe('rear')
  expect(pick(120, [0, -200], [0, 0])).toBe('front')
  expect(pick(80, [0, 200], [0, 0])).toBeUndefined()
  expect(pick(92, [0, 200], [0, 0])).toBeUndefined()
  expect(pick(152, [0, 200], [0, 0])).toBeUndefined()
  expect(pick(120, [0, 56], [0, 0])).toBeUndefined()
  expect(pick(94, [65, 200], [94, 50])).toBeUndefined()
})
