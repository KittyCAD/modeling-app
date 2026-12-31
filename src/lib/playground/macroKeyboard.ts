import * as T from 'three'

function outline(x: number, y: number, r: number, usb = false) {
  const shape = new T.Shape()
  const q = Math.PI / 2
  shape.absarc(x - r, y - r, r, 0, q, false)
  if (usb) {
    shape.lineTo(4.9, y)
    shape.lineTo(4.9, 37.9)
    shape.lineTo(-4.9, 37.9)
    shape.lineTo(-4.9, y)
  }
  shape.absarc(r - x, y - r, r, q, 2 * q, false)
  shape.absarc(r - x, r - y, r, 2 * q, 3 * q, false)
  shape.absarc(x - r, r - y, r, 3 * q, 4 * q, false)
  shape.closePath()
  return shape
}

function extrude(shape: T.Shape, depth: number, bevel = 0) {
  return new T.ExtrudeGeometry(shape, {
    depth: depth - 2 * bevel,
    bevelEnabled: bevel > 0,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelSegments: 3,
    curveSegments: 6,
  }).translate(0, 0, bevel)
}

// Loft the 18 mm skirt into the 12.6 mm crown, then sweep inward along
// the spherical finger dish. All eleven keys share this geometry.
function keycap() {
  const points: number[] = []
  const indices: number[] = []
  const colors: number[] = []
  const count = 64
  function ring(path: T.Vector2[], z: number, shade: number) {
    const offset = points.length / 3
    for (let i = 0; i < count; i++) {
      const { x, y } = path[i]
      points.push(x, y, z)
      colors.push(shade, shade, shade)
      if (offset) {
        const a = offset + i
        const b = offset + ((i + 1) % count)
        indices.push(a - count, b - count, b, b, a, a - count)
      }
    }
  }
  function skirt(half: number, r: number, z: number, light: number) {
    ring(outline(half, half, r).getSpacedPoints(count), z, light)
  }
  skirt(7.5, 1.5, 1.6, 0.25)
  skirt(7.5, 1.5, 0, 0.35)
  skirt(8.9, 1.9, 0, 0.6)
  skirt(9, 2, 0.12, 0.52)
  skirt(6.4, 3, 7.7, 0.95)
  skirt(6.3, 3, 7.91, 1.15)
  skirt(6.1, 2.8, 8, 1)
  const rays = outline(6.1, 6.1, 2.8)
    .getSpacedPoints(count)
    .map((p) => p.normalize())
  const dish = Math.sqrt(20 ** 2 - 19.3 ** 2)
  for (let i = 8; i >= 0; i--) {
    const r = (dish * i) / 8
    ring(
      rays.map((p) => p.clone().multiplyScalar(r)),
      27.3 - Math.sqrt(400 - r * r),
      0.7 + (0.28 * i) / 8
    )
  }
  const cap = new T.BufferGeometry()
  cap.setIndex(indices)
  cap.setAttribute('position', new T.Float32BufferAttribute(points, 3))
  cap.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  cap.computeVertexNormals()
  return cap
}

function dial() {
  const body = new T.Shape()
  const step = Math.PI / 6
  const r = 8.88
  const arc = 2 * Math.asin(0.92 / (2 * r))
  const edge = (Math.PI + arc) / 2
  for (let i = 0; i < 12; i++) {
    const a = i * step
    body.absarc(
      r * Math.cos(a),
      r * Math.sin(a),
      0.92,
      a - edge,
      a + edge,
      true
    )
    body.absarc(0, 0, r, a + arc, a + step - arc, false)
  }
  const dot = new T.Path()
  dot.absarc(5.5, 0, 1.12, 0, 2 * Math.PI, true)
  body.holes.push(dot)
  return extrude(body, 13, 0.12)
}

// The project uses millimetres, Z up and a datum on the case underside.
export function macroKeyboard(metal: T.Texture) {
  const group = new T.Group()
  const parts = new T.Group()
  parts.rotation.x = -Math.PI / 2
  parts.position.y = 2.5
  group.add(parts)
  function add(
    geometry: T.BufferGeometry,
    material: T.Material,
    z: number,
    x = 0,
    y = 0
  ) {
    const mesh = new T.Mesh(geometry, material)
    mesh.position.set(x, y, z)
    mesh.castShadow = true
    parts.add(mesh)
  }
  function cylinder(r: number, height: number, sides = 32) {
    return new T.CylinderGeometry(r, r, height, sides).rotateX(Math.PI / 2)
  }
  const charcoal = new T.MeshMatcapMaterial({
    matcap: metal,
    color: new T.Color(0x24262b).multiplyScalar(4.3),
  })
  const black = new T.MeshPhongMaterial({ color: 0x1a1a1c })
  const silver = new T.MeshMatcapMaterial({ matcap: metal, color: 0xc8ccd2 })
  const plate = new T.MeshPhongMaterial({
    color: new T.Color(0xff4a18).multiplyScalar(0.63),
  })
  const floor = outline(32.25, 40.8, 6)
  const foot = cylinder(5, 2.5)
  const head = cylinder(2.75, 3)
  const socket = cylinder(2.5 / Math.sqrt(3), 0.35, 6)
  for (const x of [-1, 1]) {
    for (const y of [-1, 1]) {
      const recess = new T.Path()
      recess.absarc(26.5 * x, 19.05 * y, 3.1, 0, 2 * Math.PI, true)
      floor.holes.push(recess)
      add(foot, black, -1.25, 24 * x, 32 * y)
      add(head, charcoal, 1.7, 26.5 * x, 19.05 * y)
      add(socket, black, 0.33, 26.5 * x, 19.05 * y)
    }
  }
  add(extrude(floor, 9.3), charcoal, 0)
  add(extrude(outline(32.25, 40.8, 6, true), 3.8), charcoal, 9.3)
  const rim = outline(31.25, 39.8, 5)
  rim.holes.push(outline(30.75, 39.3, 4.5))
  const fillet = extrude(rim, 2.5, 1)
  const edge = fillet.getAttribute('position')
  for (let i = 0; i < edge.count; i++) {
    edge.setZ(i, Math.max(1, edge.getZ(i)))
  }
  add(fillet, charcoal, 12.1)
  add(extrude(outline(29.5, 38.05, 3.25), 1.5), plate, 13.1)

  const port = outline(4.47, 1.63, 1.2)
  port.holes.push(outline(4.14, 1.3, 0.95))
  add(extrude(port, 7.35).rotateX(Math.PI / 2), silver, 11.23, 0, 38.05)
  add(new T.BoxGeometry(6.2, 0.5, 0.6), black, 11.23, 0, 37.81)
  add(new T.BoxGeometry(12, 11.6, 6.5), silver, 12.85, -19.05, 28.575)
  add(cylinder(3.5, 7), silver, 19.6, -19.05, 28.575)
  add(dial(), charcoal, 17.6, -19.05, 28.575)
  add(cylinder(1, 0.4), black, 29.9, -13.55, 28.575)

  const housing = new T.BoxGeometry(15, 15, 5.8)
  const p = housing.getAttribute('position')
  for (let i = 0; i < p.count; i++) {
    if (p.getZ(i) > 0) {
      p.setXY(i, (p.getX(i) * 10.8) / 15, (p.getY(i) * 10) / 15)
    }
  }
  housing.computeVertexNormals()
  const nylon = new T.MeshMatcapMaterial({ matcap: metal, color: 0x393940 })
  const flanges = new T.InstancedMesh(
    new T.BoxGeometry(15.6, 15.6, 0.8),
    nylon,
    11
  )
  const switches = new T.InstancedMesh(housing, nylon, 11)
  const keys = new T.InstancedMesh(
    keycap(),
    new T.MeshPhongMaterial({ vertexColors: true, specular: 0x555555 }),
    11
  )
  const accents: Record<number, number> = {
    0: 0x00ffcc,
    1: 0xff8800,
    10: 0xff2f9e,
  }
  const placement = new T.Matrix4()
  for (let i = 0; i < 11; i++) {
    const x = (((i + 1) % 3) - 1) * 19.05
    const y = (1.5 - Math.floor((i + 1) / 3)) * 19.05
    flanges.setMatrixAt(i, placement.makeTranslation(x, y, 15))
    switches.setMatrixAt(i, placement.makeTranslation(x, y, 18.3))
    keys.setMatrixAt(i, placement.makeTranslation(x, y, 19.6))
    keys.setColorAt(i, new T.Color(accents[i] ?? 0xf4f6f8))
  }
  keys.castShadow = true
  parts.add(flanges, switches, keys)
  return group
}
