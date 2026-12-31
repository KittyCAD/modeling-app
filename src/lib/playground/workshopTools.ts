import { solderingStation } from '@src/lib/playground/solderingIron'
import * as T from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

export function addTools(scene: T.Scene, metal: T.Texture) {
  const station = solderingStation(metal)
  station.position.set(6.6, 1.121, -5.12)
  scene.add(station)

  const steel = 0xe6f1f7
  const bronze = 0xffb857
  const enamel = 0x364e5a
  const rubber = 0x263944
  const parts: T.BufferGeometry[] = []
  function part(
    shape: T.BufferGeometry,
    color: number,
    x: number,
    y: number,
    z: number
  ) {
    const geometry = shape.index ? shape.toNonIndexed() : shape
    geometry.translate(x, y, z)
    const tint = new T.Color(color).multiplyScalar(color === steel ? 1.42 : 1.1)
    const colors = new Float32Array(geometry.getAttribute('position').count * 3)
    for (let i = 0; i < colors.length; i += 3) tint.toArray(colors, i)
    geometry.setAttribute('color', new T.BufferAttribute(colors, 3))
    parts.push(geometry)
  }
  function block(
    color: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number
  ) {
    part(new T.BoxGeometry(w, h, d), color, x, y, z)
  }
  function post(x: number, y: number, size = 0.022) {
    part(
      new T.CylinderGeometry(size, size, 0.142, 18).rotateX(Math.PI / 2),
      bronze,
      x,
      y,
      -5.588
    )
  }

  // Shoulders rest on a common rail, tips get progressively shorter.
  block(enamel, 6.78, 1.962, -5.576, 0.806, 0.051, 0.165)
  block(bronze, 6.78, 1.96, -5.491, 0.806, 0.009, 0.005)
  for (const x of [6.412, 7.148]) post(x, 1.961, 0.015)
  for (let i = 0; i < 4; i++) {
    const x = 6.495 + 0.19 * i
    const shaft = 0.29 - 0.027 * i
    const handle = new T.LatheGeometry(
      [
        [0.024, -0.024],
        [0.038, 0],
        [0.052, 0.008],
        [0.053, 0.053],
        [0.042, 0.092],
        [0.042, 0.25],
        [0.053, 0.316],
        [0.052, 0.346],
        [0.036, 0.36],
      ].map(([r, y]) => new T.Vector2(r, y)),
      20
    )
    part(handle, i === 0 ? 0xdf8a31 : enamel, x, 1.988, -5.568)
    function turn(color: number, radius: number, height: number, y: number) {
      part(
        new T.CylinderGeometry(radius, radius, height, 20),
        color,
        x,
        y,
        -5.568
      )
    }
    turn(steel, 0.014, shaft, 1.985 - shaft / 2)
    turn(rubber, 0.015, 0.034, 1.986 - shaft)
    turn(bronze, 0.054, 0.019, 2.017)
    turn(bronze, 0.053, 0.014, 2.298)
    turn(steel, 0.048, 0.041, 2.359)
    for (let n = 0; n < 6; n++) turn(rubber, 0.044, 0.009, 2.101 + 0.024 * n)
  }

  // A graduated machinist's square and pliers on individual brass pegs.
  block(steel, 4.393, 2.006, -5.628, 0.111, 0.786, 0.025)
  block(enamel, 4.49, 2.377, -5.62, 0.36, 0.081, 0.057)
  block(bronze, 4.49, 2.416, -5.619, 0.36, 0.011, 0.062)
  for (let i = 0; i <= 55; i++) {
    const length = i % 5 ? 0.028 : 0.059
    block(
      rubber,
      4.448 - length / 2,
      1.636 + i * 0.0125,
      -5.614,
      length,
      0.003,
      0.004
    )
  }
  post(4.303, 2.313)
  post(4.609, 2.313)
  for (const side of [-1, 1]) {
    const x = 4.004
    post(x + side * 0.062, 2.148, 0.021)
    const stem = new T.CatmullRomCurve3(
      [
        [0, 2.168],
        [0.062, 2.094],
        [0.094, 1.972],
        [0.097, 1.864],
        [0.118, 1.786],
      ].map(([a, y]) => new T.Vector3(side * a, y, 0))
    )
    part(new T.TubeGeometry(stem, 20, 0.029, 10), 0xe86938, x, 0, -5.583)
    const jaw = new T.CylinderGeometry(0.013, 0.034, 0.206, 6).rotateZ(
      side * 0.114
    )
    part(jaw, steel, x + side * 0.027, 2.267, -5.584)
  }
  for (const [color, r, z] of [
    [steel, 0.057, -5.575],
    [rubber, 0.022, -5.551],
  ]) {
    part(
      new T.CylinderGeometry(r, r, 0.044, 22).rotateX(Math.PI / 2),
      color,
      4.004,
      2.167,
      z
    )
  }
  const rack = new T.Mesh(
    mergeGeometries(parts),
    new T.MeshMatcapMaterial({ matcap: metal, vertexColors: true })
  )
  rack.name = 'Bench tools'
  scene.add(rack)
}
