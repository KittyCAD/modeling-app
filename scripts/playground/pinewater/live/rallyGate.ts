import * as T from 'three'

// The red arch at the south-east edge of the clearing, facing the lake.
// The postcard is only a texture. Pocket Rally starts on the other side.
export const gate = { x: 10.25, z: 14.85, yaw: -2.1 }
const nx = Math.sin(gate.yaw),
  nz = Math.cos(gate.yaw)
const landing = {
  x: gate.x + 2.45 * nx,
  z: gate.z + 2.45 * nz,
  y: 1.65,
  yaw: gate.yaw + Math.PI,
  pitch: -0.04,
}

function artwork() {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 672
  const c = canvas.getContext('2d')!
  const ink = '#162439',
    ivory = '#fff4cf',
    gold = '#ffbe55'
  function rect(fill: string, x: number, y: number, w: number, h: number) {
    c.fillStyle = fill
    c.fillRect(x, y, w, h)
  }
  function shape(fill: string, ...coords: number[]) {
    c.fillStyle = fill
    c.beginPath()
    for (let i = 0; i < coords.length; i += 2)
      c.lineTo(coords[i], coords[i + 1])
    c.closePath()
    c.fill()
  }
  const gradient = c.createLinearGradient(0, 100, 0, 412)
  for (const [f, tint] of [
    [0, '#374975'],
    [0.53, '#e47870'],
    [0.84, '#ffba64'],
    [1, ivory],
  ] as const)
    gradient.addColorStop(f, tint)
  c.fillStyle = gradient
  c.fillRect(0, 0, 512, 420)
  c.fillStyle = ivory
  c.beginPath()
  c.arc(291, 314, 105, 0, Math.PI * 2)
  c.fill()
  for (let i = 0; i < 6; i++) rect('#ffb467', 175, 296 + i * 14, 221, 2 + i)
  shape(
    '#ac6267',
    0,
    234,
    75,
    307,
    121,
    281,
    257,
    374,
    365,
    290,
    411,
    322,
    512,
    236,
    512,
    426,
    0,
    426
  )
  shape(
    '#654564',
    0,
    287,
    93,
    356,
    126,
    340,
    267,
    391,
    367,
    371,
    464,
    284,
    512,
    302,
    512,
    424,
    0,
    424
  )
  rect('#342d47', 0, 397, 512, 275)
  for (let i = 0; i < 46; i++) {
    const x = (i * 113) % 512,
      h = 14 + Math.abs(x - 256) * (0.33 + 0.27 * Math.cos(i * 7))
    shape(ink, x - h * 0.29, 407, x, 407 - h, x + h * 0.29, 407)
  }
  shape('#a64d40', 241, 399, 271, 399, 840, 672, -328, 672)
  shape('#fdcf80', 243, 399, 269, 399, 792, 672, -280, 672)
  shape('#253248', 245, 399, 267, 399, 728, 672, -216, 672)
  for (const s of [-1, 1])
    for (const y of [413, 434, 477, 560]) {
      const x = 256 + s * (y - 395) * 0.62
      const h = (y - 395) * 0.39
      shape(
        ivory,
        x,
        y,
        x + h * 0.19 * s,
        y,
        x + h * 0.91 * s,
        y + h,
        x + h * 0.61 * s,
        y + h
      )
    }
  // Sunset Special, rear view, with the same cream racing stripes as the car.
  c.save()
  c.translate(256, 533)
  c.fillStyle = '#141927'
  c.beginPath()
  c.ellipse(0, 54, 124, 12, 0, 0, Math.PI * 2)
  c.fill()
  for (const s of [-1, 1]) rect('#141725', s * 79 - 17, 15, 34, 42)
  shape(
    '#ef4028',
    -99,
    38,
    -99,
    -11,
    -80,
    -25,
    -60,
    -72,
    60,
    -72,
    80,
    -25,
    99,
    -11,
    99,
    38
  )
  rect('#fc8651', -98, -15, 196, 6)
  for (const x of [-16, 4]) rect(ivory, x, -71, 12, 98)
  shape('#213345', -71, -26, -55, -64, 55, -64, 71, -26)
  shape('#506783', -67, -29, -54, -61, 28, -61, -16, -29)
  rect(ink, -102, 26, 204, 17)
  rect('#fdb036', -30, 15, 60, 18)
  for (const s of [-1, 1]) {
    rect(ink, s * 68 - 25, -5, 50, 22)
    rect('#ff6940', s * 68 - 21, -1, 42, 12)
    rect(ivory, s * 68 - 14, -1, 28, 7)
    rect(ink, s * 82 - 14, -74, 28, 8)
  }
  rect(ink, -91, -80, 182, 9)
  c.restore()
  rect(ink, 0, 0, 512, 109)
  rect('#f4532f', 0, 106, 512, 7)
  rect(gold, 0, 113, 512, 5)
  c.fillStyle = ivory
  c.textAlign = 'center'
  c.font = 'italic 1000 62px Arial, sans-serif'
  c.fillText('POCKET RALLY', 254, 77, 454)
  c.fillStyle = gold
  c.font = 'bold 23px Arial, sans-serif'
  c.fillText('S U N S E T    S L A L O M', 256, 159)
  for (let i = 0; i < 32; i++)
    rect(
      (i + Math.floor(i / 16)) % 2 ? ivory : ink,
      32 * (i % 16),
      608 + 32 * Math.floor(i / 16),
      32,
      32
    )
  const texture = new T.CanvasTexture(canvas)
  texture.colorSpace = T.SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

export function mount({ root, camera, walls }) {
  root.name = 'Pocket Rally portal'
  root.position.set(gate.x, 0, gate.z)
  root.rotation.y = gate.yaw
  const box = new T.BoxGeometry()
  const iron = new T.MeshStandardMaterial({
    color: 0x222838,
    metalness: 0.35,
    roughness: 0.54,
  })
  const red = new T.MeshStandardMaterial({ color: 0xda3424, roughness: 0.52 })
  const amber = new T.MeshBasicMaterial({ color: 0xffb637, toneMapped: false })
  const cream = new T.MeshBasicMaterial({ color: 0xfff3ce, toneMapped: false })
  const art = new T.MeshBasicMaterial({ map: artwork(), toneMapped: false })
  const plane = new T.PlaneGeometry(2.24, 2.94)
  function post(mat, x, y, w, h, d, z = 0) {
    const m = new T.Mesh(box, mat)
    m.position.set(x, y, z)
    m.scale.set(w, h, d)
    root.add(m)
  }
  for (const s of [-1, 1]) {
    const board = new T.Mesh(plane, art)
    board.rotation.y = s < 0 ? Math.PI : 0
    board.position.set(0, 1.51, s * 0.012)
    root.add(board)
    post(iron, s * 1.22, 0.14, 0.46, 0.28, 0.62)
    post(red, s * 1.22, 1.62, 0.23, 2.86, 0.31)
    post(cream, s * 1.115, 1.55, 0.034, 2.57, 0.34)
    post(iron, s * 1.22, 2.61, 0.265, 0.61, 0.375)
    post(amber, s * 1.22, 0.38, 0.25, 0.095, 0.33)
    for (let i = 0; i < 3; i++)
      post(
        i === 2 ? cream : amber,
        s * 1.22,
        2.423 + i * 0.183,
        0.14,
        0.116,
        0.4
      )
    const x = gate.x + s * 1.22 * nz,
      z = gate.z - s * 1.22 * nx
    walls.push({
      minX: x - 0.15,
      maxX: x + 0.15,
      minZ: z - 0.15,
      maxZ: z + 0.15,
    })
  }
  post(iron, 0, 3, 2.86, 0.19, 0.48)
  post(red, 0, 3.115, 2.84, 0.065, 0.47)
  post(amber, 0, 2.915, 2.4, 0.038, 0.5)
  const lights = new T.Mesh(new T.BoxGeometry(0.36, 0.045, 0.51), cream)
  root.add(lights)
  lights.position.y = 3.007
  let last: number | undefined,
    side = 0,
    next = 0
  return {
    tick(_dt, time) {
      lights.position.x = Math.sin(time * 2) * 1.13
      const { x, z, y } = camera.position
      const depth = (x - gate.x) * nx + (z - gate.z) * nz
      const offset = (x - gate.x) * nz - (z - gate.z) * nx
      // Require a short walk through the opening, never spawn, travel or restore.
      if (
        last !== undefined &&
        last * depth <= 0 &&
        last !== depth &&
        Math.hypot(depth - last, offset - side) < 0.8 &&
        Math.abs(side + ((offset - side) * last) / (last - depth)) < 0.96 &&
        y > 0.4 &&
        y < 3.1 &&
        time >= next
      ) {
        next = time + 1.5
        if (document.pointerLockElement) document.exitPointerLock()
        window.playground.portal('pocket-rally', { ...landing, time })
      }
      last = depth
      side = offset
    },
  }
}
