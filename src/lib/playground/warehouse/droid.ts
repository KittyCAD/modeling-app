import {
  type Courier,
  droidLine,
  reach,
} from '@src/lib/playground/warehouse/droidLine'
import {
  assembly,
  stationArt,
  toteArt,
} from '@src/lib/playground/warehouse/droidStations'
import type { Obstacle, Pose } from '@src/lib/playground/warehouse/site'
import * as T from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'

const ink = 0x172431
const rubber = 0x10181f
const steel = 0x8496a1
const pearl = 0xf2f2e8
const halfPi = Math.PI / 2
const { lerp, smoothstep, damp } = T.MathUtils

function link(parent: T.Group, material: T.Material) {
  const piece = assembly()
  function shell(
    c: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    r = 0.01
  ) {
    piece.add(
      c,
      new RoundedBoxGeometry(w, h, d, r > 0.03 ? 2 : 1, r).translate(x, y, z)
    )
  }
  function axle(
    c: number,
    x: number,
    y: number,
    z: number,
    r: number,
    w: number
  ) {
    piece.add(
      c,
      new T.CylinderGeometry(r, r, w, 18).rotateZ(halfPi).translate(x, y, z)
    )
  }
  function finish() {
    return piece.finish(parent, material, 1)
  }
  return { shell, axle, finish }
}

function numberPlate(id: number) {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 128
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#182733'
  ctx.fillRect(0, 0, 256, 128)
  ctx.fillStyle = '#f9fbf6'
  ctx.font = '900 116px Arial, sans-serif'
  ctx.fillText(String(id).padStart(2, '0'), 16, 106)
  for (let i = 0; i < 9; i++)
    ctx.fillRect(169 + i * 8, 28, i % 3 === 0 ? 6 : 3, 70)
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  return new T.Mesh(
    new T.PlaneGeometry(0.152, 0.076),
    new T.MeshBasicMaterial({ map })
  )
}

function body(root: T.Group, id: number, paint: number, material: T.Material) {
  const base = link(root, material)
  base.shell(ink, 0, 0.035, 0, 0.355, 0.19, 0.24, 0.062)
  base.shell(paint, 0, 0.07, 0.112, 0.257, 0.086, 0.048, 0.021)
  base.axle(steel, 0, 0, 0, 0.08, 0.367)
  base.finish()
  const trunk = new T.Group()
  root.add(trunk)
  const frame = link(trunk, material)
  frame.shell(rubber, 0, 0.212, 0, 0.255, 0.236, 0.19, 0.04)
  for (const y of [0.16, 0.203, 0.246])
    frame.shell(steel, 0, y, 0, 0.276, 0.018, 0.214, 0.008)
  frame.shell(ink, 0, 0.384, 0, 0.415, 0.29, 0.3, 0.083)
  frame.shell(pearl, 0, 0.41, 0.041, 0.426, 0.254, 0.305, 0.074)
  frame.shell(paint, 0, 0.458, 0.073, 0.433, 0.151, 0.261, 0.049)
  frame.shell(ink, 0, 0.46, 0.199, 0.188, 0.099, 0.026, 0.012)
  for (const s of [-1, 1]) {
    frame.shell(ink, s * 0.15, 0.376, 0.187, 0.025, 0.067, 0.018)
    frame.shell(steel, s * 0.15, 0.379, 0.198, 0.014, 0.039, 0.008)
    frame.axle(ink, s * 0.235, 0.457, 0, 0.084, 0.102)
  }
  frame.shell(paint, 0, 0.39, -0.156, 0.318, 0.28, 0.123, 0.039)
  frame.shell(ink, 0, 0.39, -0.217, 0.254, 0.207, 0.035)
  for (let i = 0; i < 5; i++)
    frame.shell(steel, 0, 0.323 + i * 0.032, -0.235, 0.203, 0.012, 0.01)
  frame.shell(ink, 0, 0.588, 0, 0.133, 0.148, 0.144, 0.033)
  frame.finish()
  const plate = numberPlate(id)
  plate.position.set(0, 0.46, 0.213)
  trunk.add(plate)
  const head = new T.Group()
  head.position.y = 0.614
  trunk.add(head)
  const helmet = link(head, material)
  helmet.shell(pearl, 0, 0.144, -0.006, 0.366, 0.302, 0.306, 0.09)
  helmet.shell(ink, 0, 0.138, 0.097, 0.358, 0.209, 0.165, 0.074)
  helmet.shell(0x08131c, 0, 0.137, 0.13, 0.325, 0.16, 0.116, 0.06)
  helmet.shell(paint, 0, 0.252, 0.016, 0.358, 0.083, 0.291, 0.041)
  helmet.shell(paint, 0, 0.231, 0.14, 0.364, 0.027, 0.123)
  for (const s of [-1, 1]) {
    helmet.axle(ink, s * 0.18, 0.134, -0.006, 0.074, 0.041)
    helmet.axle(paint, s * 0.203, 0.134, -0.006, 0.059, 0.014)
    helmet.axle(steel, s * 0.212, 0.134, -0.006, 0.032, 0.008)
    helmet.axle(ink, s * 0.217, 0.134, -0.006, 0.013, 0.004)
  }
  for (const x of [-0.034, 0, 0.034])
    helmet.shell(ink, x, 0.022, 0.113, 0.017, 0.011, 0.022)
  helmet.shell(ink, -0.128, 0.307, -0.073, 0.022, 0.131, 0.022)
  helmet.shell(paint, -0.128, 0.379, -0.073, 0.04, 0.04, 0.04)
  helmet.finish()
  const marker = new T.MeshBasicMaterial({ color: 0x7dffff })
  const eyes = new T.Group()
  head.add(eyes)
  eyes.position.set(0, 0.134, 0.186)
  for (const s of [-1, 1]) {
    const eye = new T.Mesh(
      new RoundedBoxGeometry(0.038, 0.074, 0.013, 2, 0.006),
      marker
    )
    eye.position.x = 0.07 * s
    eyes.add(eye)
  }
  const light = new T.Mesh(new T.SphereGeometry(0.017, 10, 8), marker)
  light.position.set(-0.128, 0.407, -0.073)
  head.add(light)
  return { trunk, head, eyes, marker }
}

function limbs(root: T.Group, s: number, paint: number, material: T.Material) {
  const leg = link(root, material)
  leg.axle(steel, 0, 0, 0, 0.082, 0.151)
  leg.shell(ink, 0, -0.205, 0, 0.117, 0.398, 0.121, 0.032)
  leg.shell(pearl, 0, -0.194, 0.004, 0.161, 0.27, 0.185, 0.043)
  leg.shell(paint, 0, -0.292, 0.005, 0.164, 0.04, 0.182)
  const shin = link(root, material)
  shin.axle(ink, 0, 0, 0, 0.087, 0.159)
  shin.axle(steel, 0, 0, 0, 0.053, 0.173)
  shin.axle(ink, 0, 0, 0, 0.023, 0.177)
  shin.shell(steel, 0, -0.219, 0, 0.102, 0.394, 0.112, 0.027)
  shin.shell(pearl, 0, -0.191, 0.028, 0.155, 0.25, 0.176, 0.038)
  shin.shell(paint, 0, -0.125, 0.087, 0.123, 0.088, 0.075, 0.022)
  shin.shell(ink, 0, -0.23, 0.117, 0.073, 0.018, 0.014)
  const shoe = link(root, material)
  shoe.axle(ink, 0, 0, 0, 0.073, 0.147)
  shoe.shell(rubber, 0, -0.089, 0.036, 0.188, 0.062, 0.314, 0.027)
  shoe.shell(ink, 0, -0.037, 0.037, 0.18, 0.094, 0.294, 0.034)
  shoe.shell(paint, 0, -0.029, 0.108, 0.186, 0.091, 0.158, 0.032)
  const arm = link(root, material)
  arm.axle(ink, 0, 0, 0, 0.094, 0.155)
  arm.shell(steel, 0, -0.159, 0, 0.103, 0.288, 0.117, 0.03)
  arm.shell(paint, 0, -0.038, 0, 0.167, 0.223, 0.202, 0.059)
  arm.axle(pearl, s * 0.081, -0.034, 0, 0.06, 0.022)
  arm.axle(ink, s * 0.094, -0.034, 0, 0.032, 0.009)
  arm.axle(steel, s * 0.1, -0.034, 0, 0.012, 0.006)
  arm.shell(ink, 0, -0.222, 0, 0.121, 0.049, 0.137)
  const fore = link(root, material)
  fore.axle(ink, 0, 0, 0, 0.068, 0.135)
  fore.axle(steel, 0, 0, 0, 0.046, 0.15)
  fore.shell(steel, 0, -0.146, 0, 0.086, 0.262, 0.094)
  fore.shell(pearl, 0, -0.139, 0, 0.137, 0.181, 0.147, 0.035)
  fore.shell(paint, 0, -0.199, 0, 0.14, 0.038, 0.15)
  fore.shell(ink, 0, -0.257, 0, 0.103, 0.067, 0.107, 0.017)
  const hand = link(root, material)
  hand.axle(steel, 0, 0, 0, 0.057, 0.088)
  hand.shell(ink, -s * 0.029, 0, 0.016, 0.064, 0.123, 0.134, 0.026)
  for (const y of [-0.043, 0, 0.043])
    hand.shell(rubber, -s * 0.047, y, 0.057, 0.043, 0.033, 0.091, 0.011)
  return {
    s,
    thigh: leg.finish(),
    shin: shin.finish(),
    shoe: shoe.finish(),
    arm: arm.finish(),
    fore: fore.finish(),
    hand: hand.finish(),
  }
}

// Equal links in the sagittal plane. Knees fold forward, elbows backward.
function bend(
  first: T.Mesh,
  second: T.Mesh,
  length: number,
  y: number,
  z: number,
  sign: number
) {
  const dy = first.position.y - y,
    dz = z - first.position.z
  const angle = -Math.atan2(dz, dy)
  const flex = sign * Math.acos(Math.min(1, Math.hypot(dy, dz) / (2 * length)))
  first.rotation.x = angle + flex
  second.position.copy(first.position)
  second.position.y -= Math.cos(first.rotation.x) * length
  second.position.z -= Math.sin(first.rotation.x) * length
  second.rotation.x = angle - flex
}

function shade() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 64
  const ctx = canvas.getContext('2d')!
  const fade = ctx.createRadialGradient(32, 32, 0, 32, 32, 32)
  fade.addColorStop(0, '#fff')
  fade.addColorStop(0.44, '#ffffff94')
  fade.addColorStop(1, '#ffffff00')
  ctx.fillStyle = fade
  ctx.fillRect(0, 0, 64, 64)
  return new T.CanvasTexture(canvas)
}

function workDroid(id: number, paint: number, map: T.Texture, bin: T.Group) {
  const root = new T.Group()
  root.name = 'Courier ' + id
  const material = new T.MeshStandardMaterial({
    vertexColors: true,
    metalness: 0.16,
    roughness: 0.53,
  })
  const pelvis = new T.Group()
  root.add(pelvis)
  const { trunk, head, eyes, marker } = body(pelvis, id, paint, material)
  const sides = [-1, 1].map((s) => limbs(root, s, paint, material))
  const tote = bin.clone()
  root.add(tote)
  const shadow = new T.Mesh(
    new T.PlaneGeometry(1.21, 1.22),
    new T.MeshBasicMaterial({
      color: 0x132230,
      transparent: true,
      opacity: 0.4,
      map,
      depthWrite: false,
    })
  )
  shadow.rotation.x = -halfPi
  shadow.position.y = 0.024
  root.add(shadow)
  const feet = sides.map((side) => {
    const contact = shadow.clone()
    contact.scale.set(0.28, 0.42, 1)
    contact.material = shadow.material.clone()
    root.add(contact)
    return { ...side, contact }
  })
  let gait = 0
  let pivot = 0
  function update(unit: Courier, t: number, dt: number) {
    root.position.set(unit.x, 0, -unit.y)
    const turning = Math.abs(root.rotation.y - unit.yaw)
    root.rotation.y = unit.yaw
    pivot += turning * 3
    gait = damp(gait, unit.speed > 0.01 ? 1 : 0, 16, dt)
    const phase = unit.stride / 1.16
    const cycle = phase * Math.PI * 2
    const handling = unit.job === 'lift' || unit.job === 'lower'
    const grip = handling
      ? unit.job === 'lift'
        ? unit.handling
        : 1 - unit.handling
      : Number(unit.loaded)
    const engaged = smoothstep(grip, 0, 0.42)
    const stretch = 1 - smoothstep(grip, 0.55, 1)
    const lean = engaged * stretch
    const bob = -0.021 * gait * Math.cos(2 * cycle)
    const hip = 0.873 + bob - 0.07 * lean
    pelvis.position.y = hip
    trunk.rotation.x = 0.28 * lean + 0.065 * gait + 0.039 * engaged
    head.rotation.x = 0.04 + 0.21 * lean + 0.017 * Math.sin(2 * t + id)
    head.rotation.y = (unit.waiting ? 0.32 : 0.09) * Math.sin(t * 1.41 + id * 2)
    eyes.scale.y = 1 - 0.88 * smoothstep(Math.cos(t * 1.75 + id * 2), 0.981, 1)
    marker.color.setHex(unit.waiting ? 0xffbf45 : 0x7dffff)
    const loadY = lerp(1.14 + bob, 0.99, stretch)
    const loadZ = lerp(0.388, reach, stretch)
    tote.visible = unit.loaded
    tote.position.set(0, loadY - 0.13, loadZ)
    for (const { s, thigh, shin, shoe, contact, arm, fore, hand } of feet) {
      const foot = (phase + (s === 1 ? 0.5 : 0)) % 1
      const swing = Math.max(0, 2 * foot - 1)
      const stride =
        foot < 0.5 ? 0.29 - foot * 1.16 : -0.29 * Math.cos(Math.PI * swing)
      const lift =
        0.115 * Math.sin(Math.PI * swing) ** 2 * gait +
        (turning > 0.001 ? 0.055 * Math.max(0, s * Math.sin(pivot)) : 0)
      shoe.position.set(s * 0.116, 0.12 + lift, stride * gait)
      contact.position.set(shoe.position.x, 0.025, shoe.position.z + 0.036)
      contact.material.opacity = 0.62 * (1 - smoothstep(lift, 0, 0.135))
      shoe.rotation.x = 0.24 * Math.sin(2 * Math.PI * swing) * gait
      thigh.position.set(s * 0.116, hip, 0)
      bend(thigh, shin, 0.41, shoe.position.y, shoe.position.z, -1)
      const shoulder = 0.457
      arm.position.set(
        s * 0.3,
        hip + shoulder * Math.cos(trunk.rotation.x),
        shoulder * Math.sin(trunk.rotation.x)
      )
      // Raise the fingers above the table edge before reaching for the handles.
      const reachY =
        lerp(arm.position.y - 0.592 + 0.047 * gait, loadY, engaged) +
        0.18 * Math.sin(engaged * Math.PI)
      const reachZ = lerp(0.086 - stride * gait * 0.8, loadZ, engaged)
      hand.position.set(s * 0.3, reachY, reachZ)
      hand.rotation.x = (1 - engaged) * 1.05
      bend(arm, fore, 0.31, reachY, reachZ, 1)
    }
  }
  return { root, update }
}

export function workCrew(scene: T.Scene, walls: Obstacle[]) {
  const line = droidLine(walls)
  const root = new T.Group()
  root.name = 'Work droids'
  scene.add(root)
  const colors = [0xffad16, 0x17b8ac, 0x407edd]
  const map = shade()
  const bin = toteArt()
  const crew = colors.map((paint, i) => workDroid(i + 1, paint, map, bin))
  for (const droid of crew) root.add(droid.root)
  const stations = line.tables.map((station, i) => {
    const group = new T.Group()
    root.add(group)
    group.position.set(station.x, 0, -station.y)
    group.rotation.y = station.yaw
    const lamp = stationArt(
      group,
      station.id,
      station.transfer,
      colors[i] ?? ink
    )
    const tote = bin.clone()
    group.add(tote)
    return { station, lamp, tote }
  })
  let clock = 0
  return {
    root,
    clear: line.clear,
    lookout: line.lookout,
    view: line.view,
    update(dt: number, player: Pose, guide: Pick<Pose, 'x' | 'y'>) {
      clock += dt
      line.update(dt, player, guide)
      crew.forEach((droid, i) => droid.update(line.units[i], clock, dt))
      for (const { station, lamp, tote } of stations) {
        const { progress, transfer, offset } = station
        lamp.material.color.setHex(
          progress === 1 ? 0x51ffbf : progress < 0 ? 0x526471 : 0xffb624
        )
        tote.visible = progress >= 0
        const slide = smoothstep(progress, 0.17, 1)
        const height = station === line.tables[0] ? slide : 1 - slide
        tote.position.set(
          lerp(-offset, offset, slide),
          transfer ? 0.86 : lerp(0.14, 0.86, height),
          0
        )
      }
    },
  }
}
