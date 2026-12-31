import * as T from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

export function solderingStation(metal: T.Texture): T.Group {
  const group = new T.Group()
  group.name = 'Soldering iron'
  const steel = new T.MeshMatcapMaterial({ matcap: metal, vertexColors: true })
  const enamel = new T.MeshPhongMaterial({ vertexColors: true, shininess: 22 })
  const rubber = 0x18212b
  const teal = 0x176470
  const amber = 0xffac20
  const chrome = 0xf4faff
  const parts = new Map<T.Material, T.BufferGeometry[]>()
  function add(
    geometry: T.BufferGeometry,
    color: number,
    material: T.Material = enamel
  ) {
    const part = geometry.index ? geometry.toNonIndexed() : geometry
    const tint = new T.Color(color)
    if (material === steel) {
      tint.multiplyScalar(1.9)
    }
    const colors = new Float32Array(part.getAttribute('position').count * 3)
    for (let i = 0; i < colors.length; i += 3) {
      tint.toArray(colors, i)
    }
    part.setAttribute('color', new T.BufferAttribute(colors, 3))
    const batch = parts.get(material) ?? []
    batch.push(part)
    parts.set(material, batch)
  }

  // Millimetres, with the sponge on the front edge of the cast base.
  function block(
    color: number,
    size: [number, number, number],
    center: [number, number, number],
    radius: number,
    material: T.Material = enamel
  ) {
    const shape = new RoundedBoxGeometry(...size, 1, radius)
    add(shape.translate(...center), color, material)
  }
  block(rubber, [174, 9, 161], [-17, 4.5, 6], 4)
  block(teal, [180, 23, 166], [-17, 16, 6], 8)
  block(0x16414f, [58, 33, 56], [-69, 41, -39], 7)
  block(0xb0c3cd, [86, 6, 86], [16, 29, 33], 3, steel)
  block(rubber, [81, 5, 81], [16, 30, 33], 2)
  const sponge = new T.Shape()
  sponge.moveTo(2, -34)
  sponge.lineTo(34, -34)
  sponge.lineTo(34, 34)
  sponge.lineTo(2, 34)
  sponge.absarc(2, 0, 9, Math.PI / 2, -Math.PI / 2, true)
  sponge.closePath()
  for (const angle of [0, Math.PI]) {
    const pad = new T.ExtrudeGeometry(sponge, {
      depth: 5,
      bevelSize: 1,
      bevelThickness: 1,
      bevelSegments: 1,
      curveSegments: 6,
    })
    add(
      pad
        .rotateX(-Math.PI / 2)
        .rotateY(angle)
        .translate(16, 33, 33),
      0xffd65b
    )
  }
  for (const [x, z] of [
    [-88, 68],
    [53, -57],
  ]) {
    add(
      new T.CylinderGeometry(4, 6, 3, 12).translate(x, 27.5, z),
      chrome,
      steel
    )
    add(new T.BoxGeometry(6, 0.5, 1.5).rotateY(0.7).translate(x, 29, z), rubber)
  }

  // Build the spring, barrel and grip on one axis, from tip to cord.
  const origin = new T.Vector3(-70, 57, -42)
  const axis = new T.Vector3(0.75, 0.55, 0.37).normalize()
  const tilt = new T.Quaternion().setFromUnitVectors(
    new T.Vector3(0, 1, 0),
    axis
  )
  function mount(
    geometry: T.BufferGeometry,
    color: number,
    material: T.Material
  ) {
    geometry.applyQuaternion(tilt)
    add(geometry.translate(origin.x, origin.y, origin.z), color, material)
  }
  function turn(
    color: number,
    profile: [number, number][],
    material: T.Material = enamel
  ) {
    const path = profile.map(
      ([radius, length]) => new T.Vector2(radius, length)
    )
    mount(new T.LatheGeometry(path, 24), color, material)
  }
  turn(
    0x546475,
    [
      [0, -12],
      [15, -12],
      [20, -8],
      [20, 9],
      [16, 9],
      [16, 2],
      [0, 2],
    ],
    steel
  )
  const turns = 5.5
  const steps = turns * 22
  const spring = new T.CatmullRomCurve3(
    Array.from({ length: steps + 1 }, (_, i) => {
      const t = i / steps
      const angle = t * turns * Math.PI * 2
      const r = 18 + 7 * t
      return new T.Vector3(r * Math.cos(angle), 7 + 78 * t, r * Math.sin(angle))
    })
  )
  mount(new T.TubeGeometry(spring, steps, 2.8, 8), chrome, steel)
  mount(
    new T.TorusGeometry(25, 3, 10, 36).rotateX(Math.PI / 2).translate(0, 85, 0),
    chrome,
    steel
  )

  turn(
    chrome,
    [
      [0, 10],
      [3, 22],
      [3, 32],
      [6, 34],
      [6, 72],
    ],
    steel
  )
  mount(
    new T.CylinderGeometry(10, 10, 10, 6).translate(0, 71, 0),
    0xffb150,
    steel
  )
  turn(rubber, [
    [0, 76],
    [11, 76],
    [14, 84],
    [14, 92],
    [0, 92],
  ])
  turn(amber, [
    [0, 88],
    [26, 88],
    [28, 90],
    [28, 94],
    [26, 96],
    [17, 98],
    [16, 165],
    [13, 173],
    [0, 173],
  ])
  turn(rubber, [
    [16, 99],
    [18, 101],
    [18, 133],
    [16, 136],
  ])
  for (let y = 105; y <= 129; y += 6) {
    mount(
      new T.TorusGeometry(18, 1, 6, 24).rotateX(Math.PI / 2).translate(0, y, 0),
      0x33434f,
      enamel
    )
  }
  turn(rubber, [
    [10, 172],
    [10, 179],
    [7, 182],
    [5, 201],
    [0, 201],
  ])
  const tail = origin.clone().addScaledVector(axis, 199)
  const lead = new T.CatmullRomCurve3([
    tail,
    tail.clone().addScaledVector(axis, 18),
    new T.Vector3(111, 181, 39),
    new T.Vector3(124, 173, 33),
    new T.Vector3(134, 144, 18),
    new T.Vector3(128, 50, -8),
    new T.Vector3(116, 8, -42),
    new T.Vector3(88, 7, -87),
    new T.Vector3(55, 13, -94),
    new T.Vector3(43, 16, -73),
  ])
  add(new T.TubeGeometry(lead, 52, 3.6, 8), rubber)

  for (const [material, shapes] of parts) {
    const geometry = mergeGeometries(shapes)
    geometry.translate(-16, 0, 5).scale(0.0025, 0.0025, 0.0025)
    const mesh = new T.Mesh(geometry, material)
    mesh.castShadow = true
    mesh.receiveShadow = true
    group.add(mesh)
  }
  return group
}
