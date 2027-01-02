import { MathUtils, Matrix4, Quaternion, type Vector2, Vector3 } from 'three'

/** Rotate a camera frame about the model's vertical and the camera's right axis. */
export function orbitSpherically(
  rotation: Quaternion,
  worldUp: Vector3,
  delta: Vector2,
  viewport: Pick<HTMLElement, 'clientWidth' | 'clientHeight'>,
  dragUpInverted: boolean
) {
  const back = new Vector3(0, 0, 1).applyQuaternion(rotation)
  const up = new Vector3(0, 1, 0).applyQuaternion(rotation)

  // Remove roll for spherical orbit while retaining the current up/down
  // hemisphere. At a pole keep the existing orientation: lookAt is singular.
  if (Math.abs(back.dot(worldUp)) < 1 - 1e-10) {
    const upright = worldUp.clone().multiplyScalar(up.dot(worldUp) < 0 ? -1 : 1)
    rotation.setFromRotationMatrix(
      new Matrix4().lookAt(back, new Vector3(), upright)
    )
  }

  const right = new Vector3(1, 0, 0).applyQuaternion(rotation)
  // Engine drag speeds are calibrated to a 1024 x 768 viewport.
  const yaw = MathUtils.degToRad(
    -delta.x *
      0.25 *
      (1024 / Math.max(viewport.clientWidth, 1)) *
      (dragUpInverted ? -1 : 1)
  )
  const pitch = MathUtils.degToRad(
    -delta.y * 0.25 * (768 / Math.max(viewport.clientHeight, 1))
  )
  rotation
    .premultiply(
      new Quaternion()
        .setFromAxisAngle(worldUp, yaw)
        .multiply(new Quaternion().setFromAxisAngle(right, pitch))
    )
    .normalize()
}
