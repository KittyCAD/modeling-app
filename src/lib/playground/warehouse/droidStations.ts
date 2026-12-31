import * as T from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

const graphite = 0x192733
const steel = 0x879da8
const zinc = 0xc4d2d4
const navy = 0x193951
const amber = 0xffbc22

// Each rigid piece gets a single draw, including all trim and fasteners.
export function assembly() {
  const parts: T.BufferGeometry[] = []
  function add(color: number, shape: T.BufferGeometry) {
    const part = shape.index ? shape.toNonIndexed() : shape
    const rgb = new T.Color(color)
    const colors = new Float32Array(part.attributes.position.count * 3)
    for (let i = 0; i < colors.length; i += 3) rgb.toArray(colors, i)
    part.setAttribute('color', new T.BufferAttribute(colors, 3))
    parts.push(part)
  }
  function box(
    color: number,
    size: [number, number, number],
    center: [number, number, number],
    radius = 0,
    tilt = 0
  ) {
    const shape = radius
      ? new RoundedBoxGeometry(...size, 1, radius)
      : new T.BoxGeometry(...size)
    add(color, shape.rotateZ(tilt).translate(...center))
  }
  function finish(
    parent: T.Group,
    material: T.Material = new T.MeshPhongMaterial({
      vertexColors: true,
      shininess: 24,
    }),
    scale = 0.001
  ) {
    const mesh = new T.Mesh(
      mergeGeometries(parts).scale(scale, scale, scale),
      material
    )
    mesh.receiveShadow = true
    parent.add(mesh)
    return mesh
  }
  return { add, box, finish }
}

function idPlate(id: string) {
  const canvas = document.createElement('canvas')
  canvas.width = 384
  canvas.height = 128
  const g = canvas.getContext('2d')!
  g.fillStyle = '#102e49'
  g.fillRect(0, 0, 384, 128)
  g.fillStyle = '#fffcf1'
  g.font = '900 108px Arial'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText(id.toUpperCase(), 192, 70, 335)
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 8
  const plate = new T.Mesh(
    new T.PlaneGeometry(0.318, 0.106),
    new T.MeshLambertMaterial({ map })
  )
  plate.rotation.y = Math.PI
  plate.position.set(0, 0.777, -0.316)
  return plate
}

export function stationArt(
  parent: T.Group,
  id: string,
  transfer: boolean,
  color: number
) {
  const { add, box, finish } = assembly()
  const width = transfer ? 2540 : 820
  for (const s of [-1, 1]) {
    const leg = s * (transfer ? 945 : 312)
    box(graphite, [148, 48, 570], [leg, 24, 0], 9)
    box(steel, [136, 30, 558], [leg, 55, 0], 5)
    for (const z of [-210, 210]) {
      box(navy, [92, 654, 90], [leg, 387, z], 6)
      box(color, [94, 76, 92], [leg, 131, z], 5)
    }
    box(navy, [width, 140, 68], [0, 774, 276 * s], 9)
    box(color, [width - 12, 23, 72], [0, 718, 276 * s], 4)
    box(zinc, [width - 12, 15, 62], [0, 849, 276 * s], 5)
    for (let i = 0; i < 3; i++)
      box(
        amber,
        [20, 91, 4],
        [s * (width / 2 - 35 - i * 37), 784, -311],
        0,
        -0.33
      )
  }
  if (transfer) {
    box(graphite, [2490, 68, 502], [0, 735, 0], 8)
    box(navy, [1880, 76, 80], [0, 254, 0])
    for (let i = -13; i <= 13; i++) {
      const roller = new T.CylinderGeometry(40, 40, 498, 12)
      add(
        i % 3 ? steel : zinc,
        roller.rotateX(Math.PI / 2).translate(i * 91, 820, 0)
      )
    }
    for (const s of [-1, 1]) {
      box(navy, [90, 76, 384], [s * 945, 254, 0])
      for (let i = 0; i < 3; i++)
        for (const dy of [-1, 1])
          box(
            zinc,
            [19, 52, 5],
            [s * (620 + 74 * i), 783 + dy * 17, -311],
            0,
            dy * 0.73
          )
    }
  } else {
    // The lift passes through the centre of the cabinet.
    box(graphite, [700, 68, 492], [0, 99, 0])
    for (const s of [-1, 1]) {
      box(steel, [54, 622, 426], [s * 297, 401, 0])
      box(zinc, [550, 602, 50], [0, 408, s * 213], 8)
      box(graphite, [138, 145, 490], [s * 330, 777, 0], 6)
      box(steel, [798, 145, 70], [0, 777, 212 * s], 6)
      box(zinc, [118, 18, 470], [s * 330, 851, 0], 6)
      for (let i = 0; i < 5; i++)
        box(navy, [136, 15, 9], [s * 113, 225 + i * 30, -239], 4)
    }
    box(navy, [156, 40, 20], [0, 608, -243], 7)
    box(steel, [114, 12, 22], [0, 611, -250], 5)
  }
  box(graphite, [width - 18, 34, 14], [0, 778, 313], 5)
  box(zinc, [336, 120, 9], [0, 777, -310], 4)
  box(graphite, [89, 62, 10], [-229, 777, -310], 5)
  finish(parent)
  const ready = new T.Mesh(
    new RoundedBoxGeometry(0.069, 0.04, 0.008, 1, 0.004),
    new T.MeshBasicMaterial({ color })
  )
  ready.position.set(-0.229, 0.777, -0.316)
  parent.add(idPlate(id), ready)
  return ready
}

export function toteArt() {
  const group = new T.Group()
  const { box, finish } = assembly()
  const ochre = 0xe57a16
  const lip = 0xff9e20
  box(graphite, [430, 30, 296], [0, 15, 0], 9)
  box(ochre, [424, 200, 286], [0, 118, 0], 14)
  box(lip, [452, 19, 310], [0, 31, 0], 7)
  box(lip, [460, 24, 320], [0, 205, 0], 8)
  box(graphite, [456, 26, 314], [0, 227, 0], 10)
  for (let x = -144; x <= 144; x += 48)
    box(0x405161, [20, 16, 248], [x, 242, 0], 6)
  for (const s of [-1, 1]) {
    box(graphite, [16, 72, 166], [s * 213, 130, 0], 8)
    box(steel, [18, 23, 146], [s * 221, 150, 0], 7)
    for (const z of [-1, 1]) {
      box(steel, [32, 174, 32], [s * 201, 118, z * 136], 7)
      box(lip, [14, 165, 17], [s * 124, 117, z * 144], 5)
      box(navy, [44, 39, 16], [s * 148, 204, z * 152], 4)
    }
    box(0xfff8df, [146, 73, 4], [0, 118, s * 144])
    for (let i = 0; i < 14; i++)
      box(graphite, [i % 3 === 0 ? 7 : 3, 50, 3], [i * 9 - 59, 118, s * 147])
  }
  finish(group)
  return group
}
