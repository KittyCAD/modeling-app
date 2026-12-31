import layout from '@src/lib/playground/warehouse/layout.json'
import pallet from '@src/lib/playground/warehouse/pallet.json'
import {
  bays,
  department,
  depth,
  desk,
  docks,
  type Obstacle,
  office,
  packing,
  portalPost,
  portals,
  poster,
  walk,
  width,
} from '@src/lib/playground/warehouse/site'
import * as T from 'three'

const navy = '#102e49'
const amber = '#ffbd28'
const teal = '#0a7169'
const slate = '#304650'
const white = '#fffcf1'
const pi = Math.PI
const pack = { id: 'p01', ...packing }

function paint(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  // biome-ignore lint/style/noNonNullAssertion: fresh canvases in the WebGL game have a 2D context.
  return canvas.getContext('2d')!
}

function decal(
  g: CanvasRenderingContext2D,
  width: number,
  height: number,
  unlit = false
) {
  const map = new T.CanvasTexture(g.canvas)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 8
  const Material = unlit ? T.MeshBasicMaterial : T.MeshLambertMaterial
  return new T.Mesh(
    new T.PlaneGeometry(width, height),
    new Material({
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
  const scale = Math.min(48, Math.floor(4096 / width))
  const g = paint(width * scale, depth * scale)
  g.setTransform(scale, 0, 0, -scale, 0, depth * scale)
  g.lineJoin = 'round'
  function path(points: number[][], color: string, width: number) {
    g.beginPath()
    for (const [x, y] of points) {
      g.lineTo(x, y)
    }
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
    g.font = `900 ${size}px Arial`
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillText(text, 0, 0)
    g.restore()
  }
  const west = 1.75
  const east = width - west
  const south = 4,
    north = depth - south
  const crossings = [west, walk[1][0], east]
  const routes = [
    walk,
    [
      [west, 16.75],
      [west, north],
    ],
    [
      [west, office.y + office.depth / 2],
      [office.x + 1.4, office.y + office.depth / 2],
    ],
    [
      [east, 26],
      [east, south],
      [width, south],
    ],
    [
      [east, north],
      [width, north],
    ],
    [
      [6, 0],
      [6, south],
    ],
    [
      [6, north],
      [6, depth],
    ],
  ]
  const corner = [
    [0.75, south],
    [0.75, 16],
    [west, 16.75],
  ]
  for (const [color, stroke] of [
    [white, 1.8],
    ['#388477', 1.62],
  ] as const) {
    for (const route of routes) {
      path(route, color, stroke)
    }
    path(corner, color, stroke - 0.5)
  }
  for (const y of [18, 22]) {
    path(
      [
        [0, y],
        [east - 1.45, y],
      ],
      amber,
      0.15
    )
  }
  g.fillStyle = white
  for (const x of crossings) {
    for (let y = 18.27; y < 22; y += 0.72) {
      g.fillRect(x - 0.83, y, 1.66, 0.32)
    }
  }
  stencil(8, north, 'OFFICE  →', 0.58, pi)
  stencil(8, south, '←  OFFICE', 0.58)
  g.setLineDash([1.6, 1.4])
  path(
    [
      [0, 20],
      [east - 1.45, 20],
    ],
    white,
    0.09
  )
  g.setLineDash([])
  for (let x = 8; x < width - 5; x += 12) {
    for (const direction of [-1, 1]) {
      g.save()
      g.translate(x, 20 - 1.03 * direction)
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
      ]) {
        g.lineTo(u, v)
      }
      g.fill()
      g.restore()
    }
  }
  // Station boundaries are actual tape solids in the KCL model.
  for (const b of [...bays, pack]) {
    const cx = b.x + b.width / 2
    const staging = b.id.startsWith('d')
    const machine = b.id.startsWith('m')
    const color = machine ? navy : teal
    const cy = machine ? b.y + 1.02 : b.y + b.depth - 1.02
    g.fillStyle = staging ? navy : color
    g.fillRect(cx - 2, cy - 0.78, 4, 1.56)
    stencil(cx, cy, b.id.toUpperCase(), 1.36, machine ? 0 : pi)
    if (staging) {
      for (const x of [cx - 1.42, cx + 1.42]) {
        path(
          [
            [x, b.y + 0.14],
            [x, b.y + b.depth - 2],
          ],
          amber,
          0.075
        )
      }
    } else {
      for (const dx of [-1, 1]) {
        path(
          [
            [cx + dx * 2.5, cy],
            [cx + dx * (b.width / 2 - 0.15), cy],
          ],
          white,
          0.08
        )
      }
    }
  }
  for (const pad of portals) {
    if (pad.extra) {
      g.strokeStyle = '#a3b7be'
      g.lineWidth = 0.08
      g.strokeRect(pad.x, pad.y, pad.width, pad.depth)
    }
    stencil(pad.x + 0.85, pad.centerY, pad.id.toUpperCase(), 0.58, -pi / 2)
  }
  for (let x = 12; x < width; x += 12) {
    g.save()
    g.translate(x, depth / 2)
    g.rotate(pi / 4)
    g.fillStyle = '#1a2024'
    g.fillRect(-1, -1, 2, 2)
    g.fillStyle = amber
    for (let i = -1; i < 1; i += 0.4) {
      g.fillRect(i, -1, 0.19, 2)
    }
    g.restore()
  }
  const plane = decal(g, width, depth)
  plane.rotation.x = -pi / 2
  plane.position.set(width / 2, 0.003, -depth / 2)
  return plane
}

export function factorySign(
  code: string,
  title: string,
  color = navy,
  heading = 'WAREHOUSE    /    01'
) {
  const g = paint(768, 192)
  g.fillStyle = color
  g.fillRect(0, 0, 768, 192)
  g.fillStyle = amber
  g.fillRect(0, 0, 222, 192)
  g.font = '900 90px Arial'
  g.fillStyle = navy
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  if (code === '←' || code === '→' || code === '↑') {
    g.save()
    g.translate(111, 96)
    g.rotate(code === '←' ? pi : code === '↑' ? -pi / 2 : 0)
    g.beginPath()
    for (const [x, y] of [
      [-62, -12],
      [10, -12],
      [10, -42],
      [68, 0],
      [10, 42],
      [10, 12],
      [-62, 12],
    ]) {
      g.lineTo(x, y)
    }
    g.fill()
    g.restore()
  } else {
    g.fillText(code, 111, 99, 192)
  }
  g.textAlign = 'left'
  g.fillStyle = white
  g.font = 'bold 32px Arial'
  g.fillText(heading, 250, 52, 490)
  g.font = '900 68px Arial'
  g.fillText(title.toUpperCase(), 248, 124, 488)
  return g
}

const steel = '#b0bfc2'
const black = '#26343a'

// In plan coordinates positive y is north and z is elevation. Batch details
// across areas to keep material switches independent of the station counts.
function detailBatch(room: T.Group, high: T.Group, walls: Obstacle[]) {
  type Instance = { matrix: T.Matrix4; color: T.Color }
  const suspended: Instance[] = []
  const pieces: Instance[] = [],
    cylinders: Instance[] = []
  function roll(
    x: number,
    y: number,
    z: number,
    diameter: number,
    length: number,
    color: string,
    horizontal = false
  ) {
    const matrix = new T.Matrix4().makeRotationX(horizontal ? pi / 2 : 0)
    matrix
      .scale(new T.Vector3(diameter, length, diameter))
      .setPosition(x, z, -y)
    cylinders.push({ matrix, color: new T.Color(color) })
  }
  function board(
    g: CanvasRenderingContext2D,
    x: number,
    y: number,
    z: number,
    w: number,
    rotation = 0,
    unlit = false
  ) {
    const face = decal(g, w, (w * g.canvas.height) / g.canvas.width, unlit)
    face.position.set(x, z, -y)
    face.rotation.y = rotation
    room.add(face)
    return face
  }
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
    const group = z - h / 2 > 3.2 ? suspended : pieces
    group.push({ matrix, color: new T.Color(color) })
  }
  function populate(
    geometry: T.BufferGeometry,
    instances: Instance[],
    group = room
  ) {
    const body = new T.InstancedMesh(
      geometry,
      new T.MeshLambertMaterial(),
      instances.length
    )
    instances.forEach(({ matrix, color }, i) => {
      body.setMatrixAt(i, matrix)
      body.setColorAt(i, color)
    })
    body.castShadow = body.receiveShadow = true
    group.add(body)
  }

  function flush() {
    populate(new T.BoxGeometry(), pieces)
    populate(new T.BoxGeometry(), suspended, high)
    populate(new T.CylinderGeometry(0.5, 0.5, 1, 18), cylinders)
  }
  return { board, box, roll, high, walls, flush }
}

type Details = ReturnType<typeof detailBatch>

function stationSigns({ high, box }: Details) {
  for (const bay of [...bays, pack]) {
    const x = bay.x + bay.width / 2
    const north = bay.id.startsWith('m')
    const dock = bay.id.startsWith('d')
    const y = north ? bay.y : dock ? 0.12 : bay.y + bay.depth
    const z = dock ? 5.15 : 4.9
    const w = dock ? 4.65 : 4.45
    const title = bay === pack ? 'Packing' : department(bay)
    const signFace = decal(
      factorySign(
        bay.id.toUpperCase(),
        title,
        north || dock ? navy : teal,
        bay === pack ? 'WEIGH    /    LABEL    /    DISPATCH' : undefined
      ),
      w,
      w / 4
    )
    signFace.position.set(x, z, -y)
    if (!north) {
      signFace.rotation.y = pi
    }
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
      for (const dx of [-1.6, 1.6]) {
        box(
          x + dx,
          y + (north ? 0.05 : -0.05),
          8.47,
          0.03,
          0.03,
          6.1,
          '#434848'
        )
      }
    }
  }
}

function portalField(g: CanvasRenderingContext2D, linked: boolean) {
  g.clearRect(0, 0, 600, 720)
  g.fillStyle = '#a3b7be33'
  g.fillRect(0, 0, 600, 720)
  g.fillStyle = '#e8edebaa'
  g.fillRect(0, 365, 600, 3)
  g.fillRect(0, 420, 600, 3)
  g.fillStyle = linked ? '#d2ebe4ee' : '#e8edebee'
  g.fillRect(0, 372, 600, 44)
  g.fillStyle = linked ? teal : slate
  g.textAlign = 'center'
  g.font = 'bold 23px Arial'
  g.fillText(linked ? 'LINKED  /  WALK THROUGH' : 'NOT LINKED', 300, 402)
}

function portalPoster({ box, board }: Details) {
  if (!poster) return
  const { x, y, depth } = poster
  const g = paint(800, 1024)
  g.fillStyle = '#f2f3ee'
  g.fillRect(0, 0, 800, 1024)
  g.fillStyle = slate
  g.fillRect(0, 0, 800, 156)
  g.font = 'bold 78px Arial'
  g.fillStyle = white
  g.fillText('Portal guide', 48, 104)

  function section(top: number, title: string, lines: string[]) {
    g.fillStyle = '#a3b7be'
    g.fillRect(48, top - 81, 704, 3)
    g.fillStyle = slate
    g.font = 'bold 56px Arial'
    g.fillText(title, 48, top)
    g.font = '48px Arial'
    lines.forEach((line, i) => g.fillText(line, 48, top + 62 + i * 55, 704))
  }
  section(237, 'Set up a portal', [
    'Stand on the marked pad.',
    'Press E to rename the gate',
    'or link a project in Zoo.',
  ])
  section(545, 'Walk through', [
    'Visit a linked process,',
    'factory or job site.',
  ])
  section(807, 'To return', [
    'Select the warehouse tab',
    'or use Back in Play.',
  ])

  box(x, y, 2.1, 0.12, depth, 3.46, black)
  for (const side of [-1, 1]) {
    box(x, y + side, 0.2, 0.12, 0.1, 0.4, steel)
    box(x, y + side, 0.05, poster.width, 0.38, 0.1, black)
    board(g, x + side * 0.065, y, 2.1, depth - 0.08, (side * pi) / 2, true)
  }
}

function portalFrames({ box, board }: Details) {
  const signs = new Map<string, () => void>()
  for (const pad of portals) {
    const { id, gateX: x, centerY: y } = pad
    const field = paint(600, 720)
    const sign = paint(960, 160)
    const textures: T.Texture[] = []
    function refresh() {
      portalField(field, !!(pad.linked || pad.destination))
      sign.fillStyle = slate
      sign.fillRect(0, 0, 960, 160)
      sign.fillStyle = '#c8d7da'
      sign.fillRect(192, 32, 3, 96)
      sign.textBaseline = 'middle'
      sign.font = 'bold 64px Arial'
      sign.fillText(id.toUpperCase(), 32, 82)
      sign.fillStyle = white
      sign.font = 'bold 82px Arial'
      sign.fillText(pad.label, 232, 82, 690)
      for (const map of textures) map.needsUpdate = true
    }
    refresh()
    signs.set(id, refresh)
    box(x, y, 3.27, 0.36, 3.12, 0.54, black)
    for (const side of [-1, 1]) {
      const post = y + side * portalPost.offset
      box(x, post, 0.13, portalPost.width, portalPost.depth, 0.26, black)
      box(x, post, 1.63, 0.26, 0.2, 2.74, steel)
      box(x, post, 1.63, 0.28, 0.12, 2.74, slate)
      for (const z of [0.32, 2.94]) box(x, post, z, 0.31, 0.24, 0.12, black)
      const face = board(
        sign,
        x + side * 0.185,
        y,
        3.27,
        3,
        (side * pi) / 2,
        true
      )
      if (face.material.map) textures.push(face.material.map)
      const pane = board(
        field,
        x + side * 0.005,
        y,
        1.5,
        2.5,
        (side * pi) / 2,
        true
      )
      pane.renderOrder = 1
      if (pane.material.map) textures.push(pane.material.map)
    }
  }
  return (id: string) => signs.get(id)?.()
}

function freightYard({ box, roll, board, walls }: Details) {
  function stack(x: number, y: number, layers: number) {
    walls.push({ x, y, width: 1.2, depth: 1 })
    for (let layer = 0; layer < layers; layer++) {
      for (const part of pallet.families) {
        for (const [u, v, z, w, d, h] of part.elements) {
          box(
            x + u,
            y + v,
            z + 0.144 * layer,
            w,
            d,
            h,
            part.material === 'block' ? '#986847' : '#deb688'
          )
        }
      }
    }
  }
  // A south-west return point keeps forklift traffic off the visitor approach.
  for (let i = 0; i < 5; i++) {
    stack(-5 + i * 1.43, -26, 4 + ((i * 3) % 5))
  }
  for (const x of [-6.2, 1.82]) {
    for (const h of [0.59, 1.06]) {
      box(x, -26, h, 0.08, 3.14, 0.08, amber)
    }
    for (const y of [-24.5, -26, -27.5]) {
      roll(x, y, 0.56, 0.09, 1.12, amber)
    }
    walls.push({ x, y: -26, width: 0.09, depth: 3.1 })
  }
  // Corrugated stores with twin doors and locking bars toward the yard.
  for (const [y, color] of [
    [-34, '#327d8a'],
    [-37, '#ad5036'],
  ] as const) {
    const x = -2.25
    walls.push({ x, y, width: 12.2, depth: 2.44 })
    box(x, y, 1.28, 12.14, 2.36, 2.6, color)
    for (const side of [-1, 1]) {
      for (let i = 0; i < 42; i++) {
        box(
          x - 5.86 + i * 0.286,
          y + side * 1.19,
          1.27,
          0.148,
          0.052,
          2.45,
          color
        )
      }
      for (const h of [0.05, 2.5]) {
        box(x, y + side * 1.18, h, 12.2, 0.09, 0.11, color)
      }
      box(x + 6.088, y + 0.59 * side, 1.28, 0.06, 1.13, 2.49, color)
      for (const v of [0.23, 0.91]) {
        roll(x + 6.14, y + side * v, 1.27, 0.041, 2.47, '#d1dadb')
        box(x + 6.18, y + side * v, 0.93, 0.05, 0.31, 0.046, '#d1dadb')
      }
    }
  }
  board(factorySign('↺', 'Pallet return'), -2.3, -32.76, 1.68, 3.9, pi)
  // Pallets line one side of each empty lane. A placed project owns the full bay.
  for (const bay of bays) {
    if (!bay.id.startsWith('d') || Object.hasOwn(layout.placements, bay.id)) {
      continue
    }
    const x = bay.x + 0.9
    for (const dy of [7.5, 8.75, 10]) {
      const cy = bay.y + dy
      stack(x, cy, 1)
      const h = dy === 10 ? 1.04 : 1.56
      for (let i = 0; i < Math.round(h / 0.52); i++) {
        for (const u of [-0.289, 0.289]) {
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
            box(x + u, cy + v, 0.658 + i * 0.52, 0.065, 0.46, 0.004, '#e0c290')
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
      }
      for (const dx of [-0.36, 0.36]) {
        box(x + dx, cy, h + 0.148, 0.035, 0.94, 0.01, navy)
        box(x + dx, cy + 0.47, h / 2 + 0.144, 0.035, 0.01, h, navy)
      }
    }
  }
}

function packingLine({ box, roll, board, walls }: Details) {
  // The bench, its supports and the room shell are part of the KCL schedule.
  const px = packing.x + packing.width / 2,
    py = packing.y + packing.depth / 2
  const kraft = '#d8a56d'
  function parcel(
    x: number,
    y: number,
    z: number,
    w: number,
    d: number,
    h: number
  ) {
    box(x, y, z + h / 2, w, d, h, kraft)
    box(x, y, z + h + 0.002, 0.068, d, 0.004, '#efd5a6')
    box(x, y + d / 2 + 0.002, z + h / 2, 0.2, 0.006, 0.125, white)
    for (let i = 0; i < 12; i++) {
      box(
        x - 0.08 + i * 0.015,
        y + d / 2 + 0.007,
        z + h / 2,
        i % 3 === 0 ? 0.01 : 0.005,
        0.002,
        0.08,
        black
      )
    }
  }
  // Short gravity roller conveyor east of the bench, towards dispatch.
  const line = px + 2.85
  walls.push({ x: line, y: py, width: 2.1, depth: 0.96 })
  for (const side of [-0.44, 0.44]) {
    box(line, py + side, 0.869, 2.1, 0.07, 0.14, navy)
    for (const dx of [-0.95, 0.95]) {
      box(line + dx, py + side, 0.42, 0.082, 0.07, 0.84, steel)
    }
  }
  for (let i = 0; i < 19; i++) {
    roll(px + 1.86 + i * 0.11, py, 0.9, 0.095, 0.85, steel, true)
  }
  parcel(line + 0.21, py, 0.95, 0.49, 0.51, 0.39)
  // Bench scale. Its display and the labels face the operator to the north.
  box(px - 0.83, py, 0.995, 0.86, 0.71, 0.09, black)
  box(px - 0.83, py, 1.056, 0.8, 0.67, 0.04, steel)
  parcel(px - 0.83, py, 1.076, 0.52, 0.51, 0.36)
  roll(px - 1.36, py, 1.218, 0.039, 0.54, steel)
  box(px - 1.36, py, 1.532, 0.36, 0.08, 0.17, black)
  const scale = paint(256, 96)
  scale.fillStyle = '#113330'
  scale.fillRect(0, 0, 256, 96)
  scale.fillStyle = '#89ffd5'
  scale.font = 'bold 53px monospace'
  scale.fillText('3.75 kg', 14, 66)
  board(scale, px - 1.36, py + 0.044, 1.532, 0.32, pi)
  for (const dx of [0.32, 0.61, 0.9]) {
    roll(px + dx, py - 0.27, 1.07, 0.24, 0.24, white)
    roll(px + dx, py - 0.27, 1.193, 0.09, 0.01, kraft)
    roll(px + dx, py - 0.27, 1.2, 0.065, 0.005, black)
  }
  box(px + 0.83, py + 0.27, 1.068, 0.4, 0.32, 0.23, navy)
  box(px + 0.83, py + 0.27, 1.195, 0.41, 0.33, 0.07, steel)
  box(px + 0.83, py + 0.437, 1.05, 0.3, 0.015, 0.066, black)
  box(px + 0.83, py + 0.47, 1.05, 0.24, 0.13, 0.014, white)
  box(px + 0.83, py + 0.529, 0.992, 0.24, 0.015, 0.116, white)
  // Flat cartons and packing tape at the back of the table.
  for (let i = 0; i < 9; i++) {
    box(
      px + 1.36,
      py - 0.12,
      0.977 + i * 0.034,
      0.64,
      0.75,
      0.031,
      i % 2 ? kraft : '#bb875f'
    )
  }
  for (const dx of [0.24, 0.44]) {
    roll(px + dx, py + 0.18, 0.99, 0.155, 0.08, amber)
    roll(px + dx, py + 0.18, 1.031, 0.102, 0.005, white)
    roll(px + dx, py + 0.18, 1.036, 0.089, 0.005, kraft)
  }
}

function workstation({ box, board }: Details) {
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
  face.drawImage(
    factorySign('01', 'KCL station', navy, 'OVERSEER    /    FLOOR PLAN')
      .canvas,
    0,
    0
  )
  face.font = 'bold 23px Arial'
  face.textAlign = 'center'
  face.textBaseline = 'middle'
  for (const b of [...bays, pack, ...portals, { id: 'KCL', ...office }]) {
    const u = 40 + (b.x * 688) / width
    const v = 410 - ((b.y + b.depth) * 192) / depth
    const w = (b.width * 688) / width
    const h = (b.depth * 192) / depth
    face.fillStyle = b.id.startsWith('t')
      ? '#a3b7be'
      : b.id.startsWith('d')
        ? amber
        : b.id === 'KCL'
          ? white
          : b === pack
            ? '#7fdcc5'
            : '#94c9e7'
    face.fillRect(u, v, w, h)
    face.fillStyle = navy
    face.fillText(b.id.toUpperCase(), u + w / 2, v + h / 2, w * 0.85)
  }
  board(face, x, y + 0.046, 1.54, 1.28, pi)
  box(x, y + 0.293, 1.013, 0.55, 0.17, 0.026, '#202632')
  for (let i = 0; i < 17; i++) {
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
  }
  box(x - 0.46, y + 0.24, 1.003, 0.28, 0.35, 0.006, navy)
  box(x - 0.46, y + 0.24, 1.026, 0.076, 0.13, 0.04, '#33383b')
}

function overseerOffice({ box, roll, board, walls }: Details) {
  const [x, y] = desk
  // Office approach plates face inwards from the two cross aisles.
  const ox = office.x,
    oy = office.y,
    cx = ox + office.width / 2
  const door = oy + office.depth / 2
  const title = 'Overseer’s office'
  for (const [uy, side] of [
    [oy, -1],
    [oy + office.depth, 1],
  ]) {
    box(cx, uy + side * 0.12, 3.09, 3.85, 0.08, 0.89, navy)
    board(
      factorySign(side < 0 ? '←' : '→', title),
      cx,
      uy + side * 0.165,
      3.09,
      3.8,
      side < 0 ? 0 : pi
    )
  }
  box(ox - 0.12, door, 2.81, 0.08, 2.83, 0.76, navy)
  board(factorySign('01', title), ox - 0.168, door, 2.81, 2.8, -pi / 2)
  box(ox + office.width + 0.12, door, 3.09, 0.08, 3.85, 0.89, navy)
  board(
    factorySign('01', title),
    ox + office.width + 0.166,
    door,
    3.09,
    3.8,
    pi / 2
  )

  // The board lists the actual station IDs in process order.
  const plan = paint(1200, 640)
  plan.fillStyle = white
  plan.fillRect(0, 0, 1200, 640)
  plan.fillStyle = navy
  plan.fillRect(0, 0, 1200, 115)
  plan.fillStyle = white
  plan.font = 'bold 52px Arial'
  plan.fillText('Shift plan', 48, 76)
  plan.font = 'bold 30px Arial'
  plan.fillText('WAREHOUSE   /   01', 875, 72)
  const stages = [
    'Receiving',
    'Manufacturing',
    'Assembly',
    'Packing',
    'Shipping',
  ]
  const groups = [
    docks.slice(0, 1),
    bays.filter((b) => b.id.startsWith('m')),
    bays.filter((b) => b.id.startsWith('a')),
    [pack],
    docks.length === 1 ? docks : docks.slice(1),
  ]
  stages.forEach((stage, i) => {
    const v = 146 + i * 97
    plan.fillStyle = navy
    plan.font = 'bold 37px Arial'
    plan.fillText(stage, 48, v + 47)
    plan.fillStyle = '#c7d2d6'
    plan.fillRect(40, v + 72, 1120, 3)
    for (const [idx, bay] of groups[i].entries()) {
      const u = 356 + idx * 101
      plan.fillStyle = [amber, '#d9d9cb', '#94c9e7', '#7fdcc5', amber][i]
      plan.fillRect(u, v, 90, 60)
      plan.fillStyle = navy
      plan.font = 'bold 32px Arial'
      plan.fillText(bay.id.toUpperCase(), u + 9, v + 42, 73)
    }
  })
  box(ox + 0.15, oy + 2.37, 1.72, 0.09, 3.33, 1.81, navy)
  board(plan, ox + 0.2, oy + 2.37, 1.72, 3.24, pi / 2)
  box(ox + 0.22, oy + 2.37, 0.82, 0.17, 3.29, 0.05, steel)
  // A small meeting table below the corner windows.
  const tableX = ox + office.width - 2,
    tableY = oy + 2.65
  roll(tableX, tableY, 0.735, 1.54, 0.065, '#bd976d')
  roll(tableX, tableY, 0.37, 0.12, 0.74, navy)
  roll(tableX, tableY, 0.024, 0.77, 0.048, navy)
  walls.push({ x: tableX, y: tableY, width: 1.54, depth: 1.54 })
  for (const side of [-1, 1]) {
    const sy = tableY + side * 1.08
    box(tableX, sy, 0.468, 0.55, 0.54, 0.09, teal)
    box(tableX, sy + side * 0.23, 0.76, 0.55, 0.074, 0.54, teal)
    for (const dx of [-0.21, 0.21]) {
      for (const dy of [-0.2, 0.2]) {
        box(tableX + dx, sy + dy, 0.217, 0.043, 0.043, 0.43, black)
      }
    }
    walls.push({ x: tableX, y: sy, width: 0.55, depth: 0.54 })
  }
  box(tableX, tableY, 0.778, 0.59, 0.42, 0.018, white)
  for (const v of [-0.15, 0.15]) {
    box(tableX, tableY + v, 0.79, 0.49, 0.011, 0.003, teal)
  }

  const shelfX = ox + 0.43,
    shelfY = oy + office.depth - 1.83
  box(shelfX, shelfY, 0.82, 0.64, 2.7, 1.64, navy)
  walls.push({ x: shelfX, y: shelfY, width: 0.64, depth: 2.7 })
  for (let i = 0; i < 3; i++) {
    const h = 0.42 + i * 0.46
    box(shelfX + 0.33, shelfY, h, 0.028, 2.52, 0.42, black)
    for (let j = 0; j < 21; j++) {
      const v = shelfY - 1.15 + j * 0.114
      box(
        shelfX + 0.361,
        v,
        h - 0.04,
        0.05,
        0.096,
        0.33,
        [teal, steel, '#d4ad6e', navy][(i + j) % 4]
      )
      box(shelfX + 0.39, v, h, 0.012, 0.075, 0.14, white)
    }
  }
  roll(x + 0.92, y + 0.16, 1.065, 0.108, 0.13, amber)
  roll(x + 0.92, y + 0.16, 1.132, 0.091, 0.003, '#56331f')
  box(x + 0.98, y + 0.16, 1.077, 0.052, 0.011, 0.061, amber)
  // Linear ceiling strips on the office side of the roof panel.
  for (const dx of [-1.62, 1.62]) {
    box(cx + dx, door, 3.306, 0.18, 6.2, 0.054, white)
  }
}

export function fitOut(walls: Obstacle[]) {
  const room = new T.Group()
  const high = new T.Group()
  room.add(striping())

  const details = detailBatch(room, high, walls)
  stationSigns(details)
  portalPoster(details)
  const refreshSign = portalFrames(details)
  freightYard(details)
  packingLine(details)
  workstation(details)
  overseerOffice(details)
  details.flush()
  return { room, high, refreshSign }
}
