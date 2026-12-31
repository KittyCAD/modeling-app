import pallet from '@src/lib/playground/warehouse/pallet.json'
import {
  bays,
  department,
  desk,
  type Obstacle,
  walk,
} from '@src/lib/playground/warehouse/site'
import * as T from 'three'

const navy = '#102e49'
const amber = '#ffbd28'
const teal = '#0a7169'
const white = '#fffcf1'
const pi = Math.PI

function paint(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas.getContext('2d')!
}

function decal(g: CanvasRenderingContext2D, width: number, height: number) {
  const map = new T.CanvasTexture(g.canvas)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 8
  return new T.Mesh(
    new T.PlaneGeometry(width, height),
    new T.MeshLambertMaterial({
      map,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
  )
}

// Draw one overlay in plan coordinates, with the north wall at the top.
function striping() {
  const g = paint(3840, 2400)
  g.setTransform(40, 0, 0, -40, 0, 2400)
  function path(points: number[][], color: string, width: number) {
    g.beginPath()
    for (const [x, y] of points) g.lineTo(x, y)
    g.lineWidth = width
    g.strokeStyle = color
    g.stroke()
  }
  function stencil(
    x: number,
    y: number,
    text: string,
    size: number,
    rotation = 0
  ) {
    g.save()
    g.translate(x, y)
    g.rotate(rotation)
    g.scale(0.85, -1)
    g.fillStyle = white
    g.font = '900 ' + size + 'px Arial'
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillText(text, 0, 0)
    g.restore()
  }
  for (const route of [
    walk,
    [
      [2, 6],
      [2, 54],
    ],
    [
      [94, 27],
      [94, 6],
      [96, 6],
    ],
    [
      [94, 54],
      [96, 54],
    ],
    [
      [42, 0],
      [42, 6],
    ],
    [
      [42, 54],
      [42, 60],
    ],
  ]) {
    path(route, white, 2)
    path(route, '#388477', 1.82)
  }
  for (const y of [18, 24])
    path(
      [
        [0, y],
        [93, y],
      ],
      amber,
      0.15
    )
  for (const x of [39.5, 44.5])
    path(
      [
        [x, 1],
        [x, 59],
      ],
      amber,
      0.14
    )
  g.fillStyle = white
  for (const x of [2, 56, 94]) {
    for (let y = 18.25; y < 24; y += 0.75) g.fillRect(x - 0.95, y, 1.9, 0.36)
  }
  for (const y of [6, 54]) {
    for (let x = 39.75; x < 44.5; x += 0.7) g.fillRect(x, y - 0.95, 0.32, 1.9)
  }
  g.setLineDash([1.6, 1.4])
  path(
    [
      [0, 21],
      [93, 21],
    ],
    white,
    0.09
  )
  g.setLineDash([])
  for (const x of [10, 28, 49, 66, 85]) {
    for (const direction of [-1, 1]) {
      g.save()
      g.translate(x, 21 - 1.46 * direction)
      g.scale(direction, 1)
      g.beginPath()
      for (const [u, v] of [
        [-1.45, 0.14],
        [0.35, 0.14],
        [0.35, 0.48],
        [1.45, 0],
        [0.35, -0.48],
        [0.35, -0.14],
        [-1.45, -0.14],
      ])
        g.lineTo(u, v)
      g.fill()
      g.restore()
    }
  }
  for (const b of bays) {
    const cx = b.x + b.width / 2
    const staging = b.id.startsWith('d')
    const machine = b.id.startsWith('m')
    const color = staging ? amber : machine ? navy : teal
    g.strokeStyle = color
    g.lineWidth = 0.13
    g.strokeRect(b.x + 0.07, b.y + 0.07, b.width - 0.14, b.depth - 0.14)
    for (const x of [0, b.width])
      for (const y of [0, b.depth]) {
        const u = b.x + x,
          v = b.y + y
        path(
          [
            [u + (x ? -1 : 1), v],
            [u, v],
            [u, v + (y ? -1 : 1)],
          ],
          white,
          0.16
        )
      }
    const cy = machine ? b.y + 1.02 : b.y + b.depth - 1.02
    g.fillStyle = staging ? navy : color
    g.fillRect(cx - 2, cy - 0.78, 4, 1.56)
    stencil(cx, cy, b.id.toUpperCase(), 1.36, machine ? 0 : pi)
    if (staging) {
      for (const x of [cx - 1.42, cx + 1.42])
        path(
          [
            [x, 4],
            [x, 13],
          ],
          amber,
          0.075
        )
    } else {
      for (const dx of [-1, 1]) {
        path(
          [
            [cx + dx * 2.5, cy],
            [cx + dx * 4.5, cy],
          ],
          white,
          0.08
        )
      }
    }
  }
  for (let x = 12; x < 96; x += 12) {
    g.save()
    g.translate(x, 30)
    g.rotate(pi / 4)
    g.fillStyle = '#1a2024'
    g.fillRect(-1, -1, 2, 2)
    g.fillStyle = amber
    for (let i = -1; i < 1; i += 0.4) g.fillRect(i, -1, 0.19, 2)
    g.restore()
  }
  const plane = decal(g, 96, 60)
  plane.rotation.x = -pi / 2
  plane.position.set(48, 0.003, -30)
  return plane
}

function sign(code: string, title: string, color = navy) {
  const g = paint(768, 192)
  g.fillStyle = color
  g.fillRect(0, 0, 768, 192)
  g.fillStyle = amber
  g.fillRect(0, 0, 222, 192)
  g.font = '900 90px Arial'
  g.fillStyle = navy
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText(code, 111, 99, 192)
  g.textAlign = 'left'
  g.fillStyle = white
  g.font = 'bold 32px Arial'
  g.fillText('WAREHOUSE    /    01', 250, 52)
  g.font = '900 68px Arial'
  g.fillText(title.toUpperCase(), 248, 124, 488)
  return g
}

export function fitOut(walls: Obstacle[]) {
  const room = new T.Group()
  const high = new T.Group()
  room.add(striping())
  const pieces: { matrix: T.Matrix4; color: T.Color }[] = []
  function box(
    x: number,
    y: number,
    z: number,
    w: number,
    d: number,
    h: number,
    color: string
  ) {
    const matrix = new T.Matrix4().makeScale(w, h, d).setPosition(x, z, -y)
    pieces.push({ matrix, color: new T.Color(color) })
  }
  for (const bay of bays) {
    const x = bay.x + bay.width / 2
    const north = bay.id.startsWith('m')
    const dock = bay.id.startsWith('d')
    const y = north ? 34 : dock ? 0.12 : 15.9
    const z = dock ? 5.15 : 6.4
    const w = dock ? 4.65 : 3.9
    const signFace = decal(
      sign(
        bay.id.toUpperCase(),
        dock ? 'Dock' : department(bay),
        bay.id.startsWith('a') ? teal : navy
      ),
      w,
      w / 4
    )
    signFace.position.set(x, z, -y)
    if (!north) signFace.rotation.y = pi
    const back = new T.Mesh(
      new T.BoxGeometry(w + 0.06, w / 4 + 0.06, 0.08),
      new T.MeshLambertMaterial({ color: navy })
    )
    back.position.set(x, z, -y + (north ? -0.05 : 0.05))
    high.add(signFace, back)
    if (!dock) {
      const reverse = signFace.clone()
      reverse.rotation.y += pi
      reverse.position.z += north ? -0.1 : 0.1
      high.add(reverse)
      for (const dx of [-1.3, 1.3])
        box(x + dx, y, 8.75, 0.03, 0.03, 4.7, '#434848')
    }
  }

  // Stack packaged stock at two receiving lanes, leaving a full lane open.
  for (const cx of [66, 90]) {
    for (const cy of [6, 7.5, 9]) {
      for (const side of [-1, 1]) {
        const x = cx + side * 1.94
        walls.push({ x, y: cy, width: 1.2, depth: 1 })
        for (const part of pallet.families) {
          for (const [u, v, z, w, d, h] of part.elements) {
            box(
              x + u,
              cy + v,
              z,
              w,
              d,
              h,
              part.material === 'block' ? '#986847' : '#deb688'
            )
          }
        }
        const h = cy === 9 ? 1.04 : 1.56
        for (let i = 0; i < Math.round(h / 0.52); i++) {
          for (const u of [-0.289, 0.289])
            for (const v of [-0.235, 0.235]) {
              box(
                x + u,
                cy + v,
                0.4 + i * 0.52,
                0.568,
                0.46,
                0.512,
                i % 2 ? '#bd905e' : '#cda36e'
              )
              box(
                x + u,
                cy + v,
                0.658 + i * 0.52,
                0.065,
                0.46,
                0.004,
                '#e0c290'
              )
              box(
                x + u,
                cy + v + 0.232,
                0.385 + i * 0.52,
                0.192,
                0.006,
                0.113,
                white
              )
            }
        }
        for (const dx of [-0.36, 0.36]) {
          box(x + dx, cy, h + 0.148, 0.035, 0.94, 0.01, navy)
          box(x + dx, cy + 0.47, h / 2 + 0.144, 0.035, 0.01, h, navy)
        }
      }
    }
  }
  const [x, y] = desk
  box(x, y, 0.47, 2.3, 0.87, 0.89, navy)
  box(x, y, 0.955, 2.4, 0.96, 0.09, '#b69572')
  for (const dx of [-0.72, 0, 0.72]) {
    for (let i = 0; i < 4; i++) {
      box(x + dx, y + 0.437, 0.2 + i * 0.19, 0.68, 0.015, 0.17, '#3e6976')
      box(x + dx, y + 0.456, 0.24 + i * 0.19, 0.48, 0.025, 0.019, '#c2ccd2')
    }
  }
  box(x, y, 1.18, 0.07, 0.08, 0.36, '#26343a')
  box(x, y, 1.54, 1.32, 0.082, 0.77, '#152327')
  const face = paint(768, 432)
  face.fillStyle = navy
  face.fillRect(0, 0, 768, 432)
  face.drawImage(sign('01', 'KCL station').canvas, 0, 0)
  face.strokeStyle = white
  face.lineWidth = 2
  for (const b of bays)
    face.strokeRect(
      60 + b.x * 7,
      395 - (b.y + b.depth) * 3.5,
      b.width * 7,
      b.depth * 3.5
    )
  const display = decal(face, 1.28, 0.72)
  display.position.set(x, 1.54, -y - 0.046)
  display.rotation.y = pi
  room.add(display)
  box(x, y + 0.293, 1.013, 0.55, 0.17, 0.026, '#202632')
  for (let i = 0; i < 17; i++)
    for (let row = 0; row < 5; row++) {
      const c = i > 13 || row === 4 ? '#9badaf' : '#485765'
      box(
        x + (i - 8) * 0.031,
        y + 0.293 + (row - 2) * 0.03,
        1.033,
        0.027,
        0.026,
        0.014,
        c
      )
    }
  box(x - 0.46, y + 0.24, 1.003, 0.28, 0.35, 0.006, navy)
  box(x - 0.46, y + 0.24, 1.026, 0.076, 0.13, 0.04, '#33383b')
  const body = new T.InstancedMesh(
    new T.BoxGeometry(),
    new T.MeshLambertMaterial(),
    pieces.length
  )
  pieces.forEach(({ matrix, color }, i) => {
    body.setMatrixAt(i, matrix)
    body.setColorAt(i, color)
  })
  body.castShadow = body.receiveShadow = true
  room.add(body)
  return { room, high }
}
