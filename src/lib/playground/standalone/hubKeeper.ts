import * as T from 'three'
import type { KeeperAppearance } from '@src/lib/playground/keeperAppearance'
import { createHuman } from '@src/lib/playground/standalone/humanoid'
import { mount } from '@src/lib/playground/standalone/ranger/rangerShape'
import {
  portrait,
  skin,
  type KeeperRig,
} from '@src/lib/playground/standalone/ranger/rangerFace'
import {
  crown,
  styleHair,
} from '@src/lib/playground/standalone/ranger/rangerHair'
import { uniform } from '@src/lib/playground/standalone/ranger/rangerGear'
import { motion } from '@src/lib/playground/standalone/ranger/rangerMotion'

export { poseArm } from '@src/lib/playground/standalone/ranger/rangerPoses'
export type KeeperOutfit = 'ranger' | 'workwear'
export function createKeeper(
  scene: T.Scene,
  outfit: KeeperOutfit = 'ranger',
  appearance: KeeperAppearance = {}
) {
  const root = new T.Group()
  root.name = 'Zookeeper'
  root.userData.outfit = outfit
  const h: KeeperRig = createHuman()
  const body = h.root
  root.add(body)
  scene.add(root)
  const face = skin(h)
  uniform(h, outfit === 'workwear')
  const head = mount(h, 'head')
  crown(head, outfit === 'workwear')
  const gaze = portrait(head, h)
  const pose = motion(h)
  const last = new T.Vector3()
  let ready = false
  const mint = 0xffce73
  const shade = document.createElement('canvas')
  shade.width = shade.height = 128
  const ctx = shade.getContext('2d')!
  const fade = ctx.createRadialGradient(64, 64, 10, 64, 64, 64)
  fade.addColorStop(0, '#fff')
  fade.addColorStop(1, '#ffffff00')
  ctx.fillStyle = fade
  ctx.fillRect(0, 0, 128, 128)
  const shadow = new T.Mesh(
    new T.CircleGeometry(0.47, 30),
    new T.MeshBasicMaterial({
      color: 0x1d2d27,
      transparent: true,
      map: new T.CanvasTexture(shade),
      opacity: 0.33,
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
  sparks.visible = false
  scene.add(sparks)
  // Snapshot resources before a hub can attach its own props to the bones.
  const owned = new Set<
    T.Skeleton | T.InstancedMesh | T.Material | T.Texture | T.BufferGeometry
  >([h.skeleton, sparks])
  function collect(object: T.Object3D) {
    if (!(object instanceof T.Mesh)) return
    owned.add(object.geometry)
    const materials: T.Material[] =
      object.material instanceof T.Material
        ? [object.material]
        : object.material
    for (const material of materials) {
      owned.add(material)
      if ('map' in material && material.map instanceof T.Texture)
        owned.add(material.map)
    }
  }
  root.traverse(collect)
  collect(sparks)

  // Only the hair changes during a live edit. Keep its meshes out of the
  // permanent rig snapshot so switching styles releases them immediately.
  let current = { ...appearance }
  let hair = styleHair(head, h, current)
  function releaseHair() {
    for (const mesh of hair) {
      mesh.removeFromParent()
      mesh.geometry.dispose()
      mesh.material.dispose()
    }
    hair = []
  }
  function setAppearance(next: KeeperAppearance) {
    if (!owned.size) return
    if (
      current.hairColor === next.hairColor &&
      current.hairStyle === next.hairStyle
    )
      return
    releaseHair()
    current = { ...next }
    hair = styleHair(head, h, current)
  }
  function dispose() {
    root.removeFromParent()
    sparks.removeFromParent()
    releaseHair()
    for (const resource of owned) resource.dispose()
    owned.clear()
  }

  const spark = new T.Object3D()
  const hand = new T.Vector3()
  function animate(
    t: number,
    dt: number,
    target: T.Vector3,
    moving: boolean,
    busy: boolean,
    floor: number,
    gesture = 'idle'
  ) {
    forward.subVectors(target, root.position)
    const dx = root.position.x - last.x,
      dz = root.position.z - last.z
    const distance = ready && moving ? Math.hypot(dx, dz) : 0
    last.copy(root.position)
    const travel = distance > 0 && distance < 0.45
    const yaw = travel ? Math.atan2(dx, dz) : Math.atan2(forward.x, forward.z)
    const angle = yaw - body.rotation.y
    body.rotation.y +=
      Math.atan2(Math.sin(angle), Math.cos(angle)) *
      (ready ? 1 - Math.exp(-dt * 12) : 1)
    ready = true
    const pitch = T.MathUtils.clamp(
      Math.atan2(1.58 + floor - target.y, Math.hypot(forward.x, forward.z)),
      -0.11,
      0.12
    )
    body.position.y = floor
    shadow.position.y = floor + 0.009
    shadow.rotation.set(-Math.PI / 2, 0, body.rotation.y, 'YXZ')
    shadow.scale.set(1, 0.68, 1)
    const action = busy || travel ? 'idle' : gesture
    const { work, salute } = pose(
      t,
      dt,
      travel ? distance : 0,
      busy && !travel,
      pitch,
      action
    )
    gaze(t, work, action, dt, salute)
    sparks.visible = busy && forward.length() < 4
    if (sparks.visible) {
      h.bones.middle_03_r.getWorldPosition(hand)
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
  return {
    root,
    animate,
    setAppearance,
    dispose,
    h,
    face,
    shadow,
    materialReady: () => face.userData.loaded,
  }
}
