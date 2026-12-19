import {
  BackSide,
  BoxGeometry,
  DataTexture,
  FloatType,
  Mesh,
  RGBAFormat,
  Vector3,
} from 'three'
import {
  cameraProjectionMatrix,
  cameraViewMatrix,
  cameraWorldMatrix,
  positionWorld,
  texture,
  vec3,
  wgslFn,
} from 'three/tsl'
import { MeshStandardNodeMaterial, type Node } from 'three/webgpu'

import source from './march.wgsl?raw'

type XY = [number, number]
type XYZ = [number, number, number]
type Curve =
  | ['line', XY, XY]
  | ['circle', XY, number]
  | ['arc', XY, number, number, number]
type Snapshot = {
  version: number
  revision: number
  body: string
  bounds: [XYZ, XYZ]
  nodes: {
    op: string
    origin: XYZ
    x: XYZ
    y: XYZ
    normal: XYZ
    length: number
    curves: Curve[]
  }[]
}
function finite(n: number) {
  return Number.isFinite(n) && Math.abs(n) <= 1e5
}
function vector(v: number[], size = 3) {
  return Array.isArray(v) && v.length === size && v.every(finite)
}
function validate(s: Snapshot) {
  if (
    s.version !== 1 ||
    !Number.isSafeInteger(s.revision) ||
    s.revision < 0 ||
    typeof s.body !== 'string' ||
    !Array.isArray(s.bounds) ||
    s.bounds.length !== 2 ||
    !s.bounds.every((a) => vector(a)) ||
    !Array.isArray(s.nodes) ||
    !s.nodes.length ||
    s.nodes.length > 128
  ) {
    throw Error('Invalid snapshot')
  }
  for (const n of s.nodes) {
    if (
      !['base', 'subtract', 'union'].includes(n.op) ||
      ![n.origin, n.x, n.y, n.normal].every((a) => vector(a)) ||
      !finite(n.length) ||
      !Array.isArray(n.curves) ||
      !n.curves.length ||
      n.curves.length > 11
    ) {
      throw Error('Invalid extrusion')
    }
    for (const c of n.curves) {
      if (!Array.isArray(c) || !vector(c[1], 2)) {
        throw Error('Invalid curve')
      }
      if (c[0] === 'line' && vector(c[2], 2)) {
        continue
      }
      if (c[0] === 'circle' && finite(c[2]) && c[2] > 0) {
        continue
      }
      if (
        c[0] === 'arc' &&
        finite(c[2]) &&
        c[2] > 0 &&
        finite(c[3]) &&
        finite(c[4])
      ) {
        continue
      }
      throw Error('Unsupported curve')
    }
  }
  return s
}
const march = wgslFn(source)

// One row per extrusion. Four frame texels, then pairs of curve endpoints and arc parameters.
export function packField(input: unknown) {
  const {
    bounds: [low, high],
    nodes,
  } = validate(input as Snapshot)
  if (low.some((v, i) => v >= high[i])) {
    throw Error('Empty field bounds')
  }
  const data = new Float32Array(28 * 4 * nodes.length)
  nodes.forEach(({ op, origin, x, y, normal, length, curves }, i) => {
    const axes = [x, y, normal].map((a) => new Vector3(...a))
    if (
      (i === 0) !== (op === 'base') ||
      !length ||
      axes.some((a, j) =>
        axes.some((b, k) => Math.abs(a.dot(b) - Number(j === k)) > 1e-5)
      )
    ) {
      throw Error('Invalid field frame or operation')
    }
    const row = i * 112
    data.set(
      [
        ...origin,
        length,
        ...x,
        curves.length,
        ...y,
        op === 'subtract' ? -1 : 1,
        ...normal,
        0,
      ],
      row
    )
    curves.forEach((c, j) => {
      const at = row + 16 + j * 8
      if (c[0] === 'circle') {
        if (curves.length !== 1) {
          throw Error('Compound circle')
        }
        data.set([...c[1], c[2], 1], row + 16)
        data[row + 15] = 1
      } else if (c[0] === 'line') {
        if (c[1][0] === c[2][0] && c[1][1] === c[2][1]) {
          throw Error('Empty segment')
        }
        data.set([...c[1], ...c[2]], at)
      } else {
        const [, center, r, start, sweep] = c
        // Split at quadrant boundaries before extending this fixture format to wider arcs.
        const quadrant = Math.floor((start + sweep / 2) / (Math.PI / 2))
        if (
          !sweep ||
          Math.min(start, start + sweep) < (quadrant * Math.PI) / 2 - 1e-8 ||
          Math.max(start, start + sweep) > ((quadrant + 1) * Math.PI) / 2 + 1e-8
        ) {
          throw Error('Unsupported arc span')
        }
        const point = (a: number) => [
          center[0] + r * Math.cos(a),
          center[1] + r * Math.sin(a),
        ]
        data.set(
          [
            ...point(start),
            ...point(start + sweep),
            ...center,
            r,
            Math.sign(Math.cos(start + sweep / 2)),
          ],
          at
        )
      }
    })
  })
  // Identical sweep intervals make extrusion monotone in profile distance.
  // Subtracting several such tools is equivalent to subtracting the minimum
  // of their circle distances once. Never regroup across another operation.
  let used = 0
  for (let i = 0; i < nodes.length; i++) {
    const row = i * 112
    const dest = used * 112
    if (row !== dest) {
      data.copyWithin(dest, row, row + 112)
    }
    used++
    if (data[dest + 15] !== 1 || nodes[i].op !== 'subtract') {
      continue
    }
    const frame = nodes[i]
    for (let count = 1; count < 22 && i + 1 < nodes.length; count++) {
      const next = nodes[i + 1]
      if (
        next.op !== 'subtract' ||
        next.curves[0][0] !== 'circle' ||
        next.length !== frame.length ||
        (['origin', 'x', 'y', 'normal'] as const).some((key) =>
          next[key].some((v, k) => v !== frame[key][k])
        )
      ) {
        break
      }
      const src = ++i * 112 + 16
      data.copyWithin(dest + 16 + count * 4, src, src + 4)
      data[dest + 7]++
    }
  }
  data.set(low, 104)
  data.set(high, 108)
  return { data: data.subarray(0, used * 112), low, high }
}

export function fieldMesh(input: unknown) {
  const { data, low, high } = packField(input)
  const map = new DataTexture(
    data,
    28,
    data.length / 112,
    RGBAFormat,
    FloatType
  )
  map.needsUpdate = true
  const size = new Vector3(high[0] - low[0], high[2] - low[2], high[1] - low[1])
    .addScalar(0.2)
    .multiplyScalar(0.001)
  const box = new BoxGeometry(...size.toArray())
  box.translate(
    (low[0] + high[0]) / 2000,
    (low[2] + high[2]) / 2000,
    -(low[1] + high[1]) / 2000
  )
  const material = new MeshStandardNodeMaterial({
    color: '#9da7b0',
    side: BackSide,
  })
  const hit = (
    march({
      rows: texture(map),
      back: positionWorld,
      world: cameraWorldMatrix,
      view: cameraViewMatrix,
      proj: cameraProjectionMatrix,
    }) as Node<'vec4'>
  ).toVar()
  material.normalNode = hit.xyz
  material.depthNode = hit.w.abs()
  material.emissiveNode = hit.w.lessThan(0).select(vec3(10, 0, 10), vec3(0))
  material.addEventListener('dispose', () => map.dispose())
  return new Mesh(box, material)
}
