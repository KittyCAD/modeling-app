import * as T from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'

const ivory = 0xfff4da
const pumpkin = 0xff6024
const rubber = 0x183140
const screen = 0x0a202d
const mint = 0x77ffed

export function createKeeper(scene: T.Scene) {
  const root = new T.Group()
  const body = new T.Group()
  const head = new T.Group()
  body.add(head)
  root.add(body)
  scene.add(root)
  const shell = (
    parent: T.Group,
    color: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    r: number
  ) => {
    const mat =
      color === mint
        ? new T.MeshBasicMaterial({ color })
        : new T.MeshStandardMaterial({
            color,
            roughness: 0.36,
            metalness: 0.06,
          })
    const part = new T.Mesh(new RoundedBoxGeometry(w, h, d, 3, r), mat)
    part.position.set(x, y, z)
    parent.add(part)
    return part
  }
  head.position.y = 0.24
  shell(head, ivory, 0, 0, 0, 0.86, 0.6, 0.64, 0.23)
  shell(head, pumpkin, 0, 0.005, -0.088, 0.88, 0.61, 0.49, 0.2)
  shell(head, rubber, 0, 0, 0.185, 0.803, 0.526, 0.36, 0.18)
  shell(head, screen, 0, 0.005, 0.229, 0.755, 0.472, 0.296, 0.14)
  const eyes: T.Mesh[] = []
  const hands: T.Group[] = []
  for (const s of [-1, 1]) {
    eyes.push(
      shell(head, mint, s * 0.149, 0.019, 0.381, 0.063, 0.143, 0.02, 0.011)
    )
    shell(
      head,
      pumpkin,
      s * 0.226,
      -0.071,
      0.377,
      0.08,
      0.023,
      0.012,
      0.006
    ).rotation.z = s * 0.08
    const ear = shell(
      head,
      pumpkin,
      s * 0.276,
      0.278,
      -0.056,
      0.2,
      0.245,
      0.17,
      0.067
    )
    ear.rotation.z = -s * 0.45
    shell(
      head,
      rubber,
      s * 0.277,
      0.3,
      0.037,
      0.121,
      0.136,
      0.034,
      0.017
    ).rotation.z = -s * 0.45
    shell(head, rubber, s * 0.422, 0, 0.01, 0.126, 0.256, 0.268, 0.07)
    shell(head, ivory, s * 0.46, 0.003, 0.009, 0.093, 0.204, 0.205, 0.044)
    shell(head, pumpkin, s * 0.509, 0.003, 0.009, 0.018, 0.11, 0.115, 0.009)
    shell(head, mint, s * 0.516, 0.003, 0.009, 0.024, 0.046, 0.052, 0.012)
    const arm = new T.Group()
    body.add(arm)
    arm.position.set(s * 0.282, -0.118, 0)
    shell(arm, rubber, 0, -0.1, 0, 0.13, 0.235, 0.14, 0.062)
    shell(arm, ivory, 0, -0.166, 0.02, 0.182, 0.239, 0.194, 0.086)
    shell(arm, pumpkin, 0, -0.225, 0.025, 0.182, 0.06, 0.188, 0.029)
    shell(arm, rubber, 0, -0.296, 0.052, 0.135, 0.115, 0.128, 0.051)
    shell(arm, rubber, -s * 0.054, -0.269, 0.103, 0.072, 0.077, 0.06, 0.027)
    hands.push(arm)
  }
  const smile = new T.CatmullRomCurve3([
    new T.Vector3(-0.056, -0.053, 0.384),
    new T.Vector3(0, -0.078, 0.384),
    new T.Vector3(0.056, -0.053, 0.384),
  ])
  head.add(
    new T.Mesh(
      new T.TubeGeometry(smile, 10, 0.011, 6, false),
      new T.MeshBasicMaterial({ color: mint })
    )
  )
  shell(body, rubber, 0, -0.088, 0, 0.33, 0.16, 0.29, 0.047)
  shell(body, ivory, 0, -0.254, 0, 0.47, 0.37, 0.367, 0.155)
  shell(body, pumpkin, 0, -0.117, 0, 0.51, 0.104, 0.41, 0.052)
  shell(
    body,
    pumpkin,
    -0.116,
    -0.229,
    0.18,
    0.094,
    0.191,
    0.044,
    0.019
  ).rotation.z = -0.25
  shell(body, rubber, 0.069, -0.25, 0.182, 0.159, 0.091, 0.022, 0.011)
  for (let i = -1; i <= 1; i++)
    shell(
      body,
      mint,
      0.069 + i * 0.036,
      -0.25,
      0.196,
      0.018,
      0.038,
      0.009,
      0.004
    )
  shell(body, rubber, 0, -0.433, 0, 0.307, 0.117, 0.261, 0.058)
  const jet = shell(body, mint, 0, -0.486, 0, 0.216, 0.069, 0.186, 0.034)
  shell(body, pumpkin, 0, -0.234, -0.205, 0.368, 0.324, 0.192, 0.08)
  shell(body, rubber, 0, -0.226, -0.299, 0.247, 0.134, 0.027, 0.013)
  for (let k = -1; k < 2; k++)
    shell(body, mint, 0, -0.226 + k * 0.036, -0.319, 0.174, 0.012, 0.01, 0.005)
  const shadow = new T.Mesh(
    new T.CircleGeometry(0.47, 30),
    new T.MeshBasicMaterial({
      color: 0x1d2d27,
      transparent: true,
      opacity: 0.23,
      depthWrite: false,
    })
  )
  shadow.rotation.x = -Math.PI / 2
  root.add(shadow)
  const forward = new T.Vector3()
  const sparks = new T.InstancedMesh(
    new T.OctahedronGeometry(1),
    new T.MeshBasicMaterial({ color: mint }),
    22
  )
  sparks.frustumCulled = false
  scene.add(sparks)
  const spark = new T.Object3D()
  const hand = new T.Vector3()
  function animate(
    t: number,
    dt: number,
    target: T.Vector3,
    moving: boolean,
    busy: boolean,
    floor: number
  ) {
    forward.subVectors(target, root.position)
    const angle = Math.atan2(forward.x, forward.z) - body.rotation.y
    body.rotation.y +=
      Math.atan2(Math.sin(angle), Math.cos(angle)) * (1 - Math.exp(-dt * 8))
    head.rotation.z = 0.065 * Math.sin(t * 1.52) + 0.06
    head.rotation.x = busy ? 0.15 * Math.sin(t * 6) + 0.2 : -0.09
    body.position.y = floor + 1.04 + 0.045 * Math.sin(t * 2.9)
    shadow.position.y = floor + 0.021
    shadow.scale.setScalar(1 + 0.06 * Math.sin(t * 2.9))
    const wave = busy || t % 13 < 2
    hands[0].rotation.z = -0.34 - 0.13 * Math.sin(t * 3)
    hands[1].rotation.z = wave
      ? 2.1 + 0.41 * Math.sin(t * 9)
      : 0.36 + 0.11 * Math.sin(t * 3)
    hands[0].rotation.x = hands[1].rotation.x = busy
      ? -1.08
      : moving
        ? 0.55
        : -0.06
    jet.scale.y = 1.25 + 0.25 * Math.sin(t * 24) + (moving ? 0.8 : 0)
    for (const eye of eyes) eye.scale.y = t % 3.81 < 0.125 ? 0.09 : 1
    sparks.visible = busy && forward.length() < 4
    if (sparks.visible) {
      hands[0].localToWorld(hand.set(0, -0.3, 0.05))
      for (let i = 0; i < sparks.count; i++) {
        const progress = (t * 1.75 + i / sparks.count) % 1
        const arc = Math.sin(Math.PI * progress)
        spark.position.lerpVectors(hand, target, progress)
        spark.position.y += arc * 0.46 + progress * 0.37
        spark.position.z += Math.sin(i * 2.4 + t * 7) * arc * 0.13
        spark.scale.setScalar(0.009 + arc * 0.023)
        spark.updateMatrix()
        sparks.setMatrixAt(i, spark.matrix)
      }
      sparks.instanceMatrix.needsUpdate = true
    }
  }
  return { root, animate }
}
