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
type Sweep = {
  op: 'base' | 'union' | 'subtract'
  x: XYZ
  y: XYZ
  normal: XYZ
  length: number
}
type Turn = { op: 'revolve'; axis: XYZ }
type Snapshot = {
  version: number
  revision: number
  body: string
  bounds: [XYZ, XYZ]
  nodes: ((Sweep | Turn) & { origin: XYZ; curves: Curve[] })[]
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
    const turn = n.op === 'revolve'
    if (
      turn &&
      (s.nodes.length !== 1 ||
        !vector(n.axis) ||
        Math.abs(Math.hypot(...n.axis) - 1) > 1e-5)
    ) {
      throw Error('Invalid revolution')
    }
    if (
      !vector(n.origin) ||
      (!turn &&
        (!['base', 'subtract', 'union'].includes(n.op) ||
          ![n.x, n.y, n.normal].every((a) => vector(a)) ||
          !finite(n.length))) ||
      !Array.isArray(n.curves) ||
      !n.curves.length ||
      n.curves.length > (turn ? 64 : 11)
    ) {
      throw Error('Invalid field node')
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

// One row per sweep or full turn. Four frame texels, then pairs of curve endpoints and arc parameters.
export function packField(input: unknown) {
  const {
    bounds: [low, high],
    nodes,
  } = validate(input as Snapshot)
  if (low.some((v, i) => v >= high[i])) {
    throw Error('Empty field bounds')
  }
  // Preserve the compact extrusion rows. A standalone meridian can be longer.
  const width = Math.max(28, 6 + 2 * nodes[0].curves.length)
  const stride = width * 4
  const data = new Float32Array(stride * nodes.length)
  nodes.forEach((node, i) => {
    const { op, origin, curves } = node
    const row = i * stride
    if (op === 'revolve') {
      data.set(origin, row)
      data[row + 7] = curves.length
      data.set(node.axis, row + 8)
      data[row + 15] = 2
    } else {
      const { x, y, normal, length } = node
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
    }
    curves.forEach((c, j) => {
      const at = row + 16 + j * 8
      if (c[0] === 'circle') {
        if (curves.length !== 1) {
          throw Error('Compound circle')
        }
        data.set([...c[1], c[2], 1], row + 16)
        data[row + 15] += 1
      } else if (c[0] === 'line') {
        if (c[1][0] === c[2][0] && c[1][1] === c[2][1]) {
          throw Error('Empty segment')
        }
        data.set([...c[1], ...c[2]], at)
      } else {
        const [, center, r, start, sweep] = c
        // Engine splits the display copy at quadrant boundaries.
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
    const row = i * stride
    const dest = used * stride
    if (row !== dest) {
      data.copyWithin(dest, row, row + stride)
    }
    used++
    const frame = nodes[i]
    if (data[dest + 15] !== 1 || frame.op !== 'subtract') {
      continue
    }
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
      const src = ++i * stride + 16
      data.copyWithin(dest + 16 + count * 4, src, src + 4)
      data[dest + 7]++
    }
  }
  data.set(low, stride - 8)
  data.set(high, stride - 4)
  return { data: data.subarray(0, used * stride), low, high, width }
}

export function fieldMesh(input: unknown) {
  const { data, low, high, width } = packField(input)
  const map = new DataTexture(
    data,
    width,
    data.length / (4 * width),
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
