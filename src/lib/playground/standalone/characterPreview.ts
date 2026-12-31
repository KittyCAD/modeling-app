import * as T from 'three'
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js'

// Position the camera from the head bone, independent of the spawn heading.
// The portrait uses a copy so it never moves the live player's companion.
export function characterPreview(scene: T.Scene, portraitOnly = false) {
  const subject = scene.getObjectByName('Zookeeper')
  const head = subject?.getObjectByName('head')
  if (!subject || !head || !(head instanceof T.Bone)) return []
  const studio = new T.Scene()
  studio.background = new T.Color(0x45595b)
  const sun = new T.DirectionalLight(0xffecd5, 2.2)
  const rim = new T.DirectionalLight(0xffdfbe, 2.5)
  studio.add(new T.HemisphereLight(0xfff8f0, 0xdec8be, 1.5), sun, rim)
  if (portraitOnly) {
    const copy = clone(subject)
    // A cutaway view can hide the live guide while chat still needs her portrait.
    copy.visible = true
    subject.updateWorldMatrix(true, false)
    subject.matrixWorld.decompose(copy.position, copy.quaternion, copy.scale)
    studio.add(copy)
  } else {
    studio.attach(subject)
    subject.visible = true
  }
  const renderer = new T.WebGLRenderer({ antialias: true })
  const camera = new T.PerspectiveCamera(24, 1, 0.01, 20)
  const base = subject.getWorldPosition(new T.Vector3())
  const center = head.getWorldPosition(new T.Vector3())
  const direction = new T.Vector3(0, 0, 1).applyQuaternion(
    head.getWorldQuaternion(new T.Quaternion())
  )
  const yaw = Math.atan2(direction.x, direction.z)
  const offset = (angle: number) =>
    new T.Vector3(Math.sin(angle + yaw), 0, Math.cos(angle + yaw))
  sun.position.copy(offset(-0.68)).setY(1)
  rim.position.copy(offset(2.42)).setY(0.64)
  function photograph(
    target: T.Vector3,
    angle: number,
    height: number,
    w: number,
    h: number
  ) {
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    camera.position
      .copy(target)
      .addScaledVector(
        offset(angle),
        height / (2 * Math.tan(T.MathUtils.degToRad(camera.fov / 2)))
      )
    camera.lookAt(target)
    renderer.render(studio, camera)
    return renderer.domElement.toDataURL('image/png')
  }
  try {
    if (portraitOnly)
      return [
        photograph(
          center.clone().addScaledVector(offset(0), 0.058),
          -0.22,
          0.48,
          128,
          128
        ),
      ]
    const body = base.clone().setY(center.y - 0.64)
    const face = center.clone().addScaledVector(offset(0), 0.058)
    return [
      photograph(body, 0.13, 2.05, 660, 900),
      photograph(face, -0.56, 0.49, 760, 760),
      photograph(body, 2.55, 2.05, 600, 840),
      photograph(face, 0, 0.29, 640, 640),
      photograph(face, Math.PI / 2, 0.48, 660, 600),
    ]
  } finally {
    renderer.dispose()
    renderer.forceContextLoss()
  }
}
