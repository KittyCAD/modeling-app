import {
  applyFieldMaterial,
  type FieldMaterial,
  parseFieldMaterial,
} from '@src/clientSideScene/localRenderer/implicit/appearance'
import source from '@src/clientSideScene/localRenderer/implicit/march.wgsl?raw'
import { MAX_IMPLICIT_BODIES } from '@src/lib/engineConnection/implicitLimits'
import { isArray } from '@src/lib/utils'
import {
  BackSide,
  BoxGeometry,
  DataTexture,
  FloatType,
  Group,
  type Material,
  Matrix4,
  Mesh,
  RGBAFormat,
  Vector3,
} from 'three'
import {
  cameraProjectionMatrix,
  cameraViewMatrix,
  cameraWorldMatrix,
  mat4,
  modelWorldMatrix,
  modelWorldMatrixInverse,
  positionLocal,
  positionWorld,
  texture,
  vec3,
  vec4,
  wgslFn,
} from 'three/tsl'
import { MeshStandardNodeMaterial, type Node } from 'three/webgpu'

type XY = [number, number]
type XYZ = [number, number, number]
type Curve =
  | ['line', XY, XY]
  | ['circle', XY, number]
  | ['arc', XY, number, number, number]
type Sweep = {
  op: 'base' | 'union' | 'subtract' | 'intersect'
  x: XYZ
  y: XYZ
  normal: XYZ
  length: number
}
type Tube = {
  op: 'tube'
  x: XYZ
  y: XYZ
  normal: XYZ
  outer: number
  inner: number
  caps: [[XY, XY], [XY, XY]]
}
type Turn =
  | { op: 'revolve'; axis: XYZ }
  | { op: 'unionRevolve'; axis: XYZ }
  | { op: 'subtractRevolve'; axis: XYZ }
  | { op: 'sector'; axis: XYZ; caps: [XYZ, XYZ] }
type Rim = {
  op: 'rim'
  origin: XYZ
  axis: XYZ
  major: number
  radius: number
}
type RollingBore = {
  op: 'rollingBore'
  origin: XYZ
  axis: XYZ
  normal: XYZ
  major: XYZ
  semiaxes: XY
  radius: number
}
type RollingUnion = {
  op: 'rollingUnion'
  origin: XYZ
  direction: XYZ
  radius: number
  walls: { offset: XYZ; axis: XYZ; radius: number; clearance: number }[]
  samples: XYZ[]
}
type Corner = ({ op: 'rollingCorner' } | { op: 'csgCorner' }) & {
  origin: XYZ
  planes: [XYZ, number][]
  radius: number
}
type RollingTrace = {
  op: 'rollingTrace'
  origin: XYZ
  direction: XYZ
  axis: XYZ
  radius: number
  slope: number
  tool: XYZ
  toolRadius: number
  offset: number
  samples: XYZ[]
}
type Loft = ({ op: 'loft' } | { op: 'subtractLoft' }) & {
  origin: XYZ
  x: XYZ
  y: XYZ
  normal: XYZ
  height: number
  control: number
  stepScale: number
  rails: [XY, XY, XY][]
}
type DiskFrame = [XYZ, XYZ, XYZ]
type RuledDisk = {
  op: 'ruledDisk'
  start: DiskFrame
  end: DiskFrame
  stepScale: number
}
type HelicalSweep = {
  op: 'helicalSweep'
  origin: XYZ
  x: XYZ
  y: XYZ
  normal: XYZ
  radius: number
  wire: number
  angle: number
  rise: number
}
type FieldNode =
  | HelicalSweep
  | RuledDisk
  | Loft
  | Corner
  | RollingTrace
  | RollingBore
  | RollingUnion
  | ((Sweep | Turn | Tube) & { origin: XYZ; curves: Curve[] })
  | Rim
type Bounds = [XYZ, XYZ]
type FieldBody = {
  body: string
  bounds: Bounds
  nodes: FieldNode[]
  material?: FieldMaterial
}
type FieldPrototype = Omit<FieldBody, 'body'> & { id: string }
type FieldInstance = {
  body: string
  bounds: Bounds
  prototype: string
  reflected?: true
  material?: FieldMaterial
  transform: { origin: XYZ; axes: [XYZ, XYZ, XYZ] }
}
const MAX_SCENE_ROWS = 1024
const MAX_BODY_ROWS = 128
const MAX_BODY_NODES = 512
const MAX_SWEEP_CURVES = 256
const MAX_OTHER_CURVES = 64
const MAX_PACKED_SCENE_BYTES = 8 * 1024 * 1024

function finite(n: number) {
  return Number.isFinite(n) && Math.abs(n) <= 1e5
}
function vector(v: number[], size = 3) {
  return isArray(v) && v.length === size && v.every(finite)
}
function validBounds(bounds: Bounds) {
  return (
    isArray(bounds) &&
    bounds.length === 2 &&
    bounds.every((v) => vector(v)) &&
    bounds[0].every((v, i) => v < bounds[1][i])
  )
}
function orthonormal(axes: Vector3[]) {
  return axes.every((a, j) =>
    axes.every((b, k) => Math.abs(a.dot(b) - Number(j === k)) <= 1e-5)
  )
}
function rigidTransform(
  transform: FieldInstance['transform'],
  reflected: FieldInstance['reflected']
) {
  if (
    typeof transform !== 'object' ||
    !transform ||
    (reflected !== undefined && reflected !== true) ||
    !vector(transform.origin) ||
    !isArray(transform.axes) ||
    transform.axes.length !== 3 ||
    !transform.axes.every((axis) => vector(axis))
  ) {
    throw Error('Invalid field transform')
  }
  const [x, y, z] = transform.axes.map((a) => new Vector3(...a))
  const reversesHandedness = new Vector3().crossVectors(x, y).dot(z) < 0
  if (!orthonormal([x, y, z]) || reversesHandedness !== (reflected === true)) {
    throw Error('Invalid field transform')
  }
  for (const axis of [x, y, z]) axis.set(axis.x, axis.z, -axis.y)
  const [tx, ty, tz] = transform.origin
  return new Matrix4()
    .makeBasis(x, z, y.negate())
    .setPosition(tx * 0.001, tz * 0.001, -ty * 0.001)
}
function validDisk(frame: DiskFrame) {
  if (!isArray(frame) || frame.length !== 3 || !frame.every((v) => vector(v)))
    return false
  const x = new Vector3(...frame[1])
  const y = new Vector3(...frame[2])
  const r2 = x.lengthSq()
  return (
    r2 > 1e-12 &&
    Math.abs(r2 - y.lengthSq()) < 1e-6 * r2 &&
    Math.abs(x.dot(y)) < 1e-6 * r2
  )
}

function validateBody(s: FieldBody) {
  if (
    typeof s !== 'object' ||
    !s ||
    'reflected' in s ||
    typeof s.body !== 'string' ||
    !s.body ||
    !validBounds(s.bounds) ||
    !isArray(s.nodes) ||
    !s.nodes.length ||
    s.nodes.length > MAX_BODY_NODES
  ) {
    throw Error('Invalid field body')
  }
  if (
    s.nodes.some((node) => node?.op === 'subtractRevolve') &&
    (s.nodes[0]?.op !== 'base' ||
      s.nodes
        .slice(1)
        .some(
          (node) => node?.op !== 'subtract' && node?.op !== 'subtractRevolve'
        ))
  ) {
    throw Error('Invalid subtractive revolution order')
  }
  if (
    s.nodes.some((node) => node?.op === 'unionRevolve') &&
    (s.nodes[0]?.op !== 'revolve' ||
      s.nodes
        .slice(1)
        .some((node) => node?.op !== 'union' && node?.op !== 'unionRevolve'))
  ) {
    // eslint-disable-next-line suggest-no-throw/suggest-no-throw -- Snapshot validation rejects invalid packets.
    throw Error('Invalid additive revolution order')
  }
  for (const [index, n] of s.nodes.entries()) {
    if (typeof n !== 'object' || !n) {
      throw Error('Invalid field node')
    }
    if (n.op === 'helicalSweep') {
      if (
        s.nodes.length !== 1 ||
        !vector(n.origin) ||
        ![n.x, n.y, n.normal].every((a) => vector(a)) ||
        !orthonormal([n.x, n.y, n.normal].map((a) => new Vector3(...a))) ||
        ![n.radius, n.wire, n.angle, n.rise].every(
          (a) => finite(a) && Number.isFinite(Math.fround(a))
        ) ||
        Math.fround(n.wire) <= 0 ||
        Math.fround(n.radius) <= Math.fround(n.wire) ||
        Math.abs(n.angle) < 2 * Math.PI - 1e-8 ||
        Math.abs(n.rise) * Math.PI <= n.wire + 0.05
      )
        throw Error('Invalid helical sweep')
      continue
    }
    if (n.op === 'ruledDisk') {
      const prev = s.nodes[index - 1]
      if (
        !validDisk(n.start) ||
        !validDisk(n.end) ||
        !finite(n.stepScale) ||
        Math.fround(n.stepScale) <= 0 ||
        n.stepScale > 1 ||
        (prev?.op !== 'ruledDisk' &&
          index !== 0 &&
          (s.nodes[0]?.op !== 'base' ||
            !s.nodes.slice(1, index).every((node) => node?.op === 'union'))) ||
        (prev?.op === 'ruledDisk' &&
          (prev.stepScale !== n.stepScale ||
            prev.end.some((v, j) => v.some((x, k) => x !== n.start[j][k]))))
      )
        throw Error('Invalid ruled disk span')
      continue
    }
    if (s.nodes[index - 1]?.op === 'ruledDisk')
      throw Error('Invalid operation after ruled disk spans')
    const isLoft = n.op === 'loft' || n.op === 'subtractLoft'
    const loftBody = s.nodes[0]?.op === 'loft'
    const loftSweepCut =
      loftBody &&
      n.op === 'subtract' &&
      (s.nodes[index - 1]?.op === 'loft' ||
        s.nodes[index - 1]?.op === 'subtractLoft' ||
        s.nodes[index - 1]?.op === 'subtract')
    if (isLoft !== loftBody && !loftSweepCut) {
      throw Error('Mixed loft operations')
    }
    if (isLoft) {
      const prior = s.nodes[index - 1]
      if (
        prior?.op === 'subtract' ||
        (prior?.op === 'subtractLoft' && n.op === 'loft')
      ) {
        throw Error('Invalid loft subtraction order')
      }
      const start = prior?.op === n.op ? prior.height : 0
      if (
        !vector(n.origin) ||
        ![n.x, n.y, n.normal].every((a) => vector(a)) ||
        !orthonormal([n.x, n.y, n.normal].map((a) => new Vector3(...a))) ||
        !finite(n.stepScale) ||
        n.stepScale <= 0 ||
        n.stepScale > 1 ||
        !finite(n.height) ||
        !finite(n.control) ||
        Math.fround(n.control) <= 0 ||
        Math.fround(n.control) >= Math.fround(n.height) - Math.fround(start) ||
        !isArray(n.rails) ||
        n.rails.length < 3 ||
        n.rails.length > 128 ||
        !n.rails.every(
          (r) => isArray(r) && r.length === 3 && r.every((p) => vector(p, 2))
        )
      ) {
        throw Error('Invalid loft rails')
      }
      if (
        prior?.op === n.op &&
        (prior.stepScale !== n.stepScale ||
          prior.rails.length !== n.rails.length ||
          (['origin', 'x', 'y', 'normal'] as const).some((key) =>
            prior[key].some((v, i) => v !== n[key][i])
          ) ||
          prior.rails.some((rail, j) =>
            rail[2].some((v, i) => v !== n.rails[j][0][i])
          ))
      )
        throw Error('Discontinuous loft spans')
      continue
    }
    if (n.op === 'rollingCorner' || n.op === 'csgCorner') {
      if (
        index !== 1 ||
        (n.op === 'rollingCorner'
          ? s.nodes.length !== 2
          : s.nodes.slice(2).some((node) => node?.op !== 'union')) ||
        s.nodes[0].op !== 'base' ||
        !vector(n.origin) ||
        !finite(n.radius) ||
        n.radius <= 0 ||
        !isArray(n.planes) ||
        n.planes.length !== 3 ||
        !n.planes.every(
          (a) =>
            isArray(a) &&
            a.length === 2 &&
            vector(a[0]) &&
            Math.abs(Math.hypot(...a[0]) - 1) < 1e-5 &&
            finite(a[1])
        )
      ) {
        throw Error(
          `Invalid ${n.op === 'rollingCorner' ? 'rolling' : 'CSG'} corner`
        )
      }
      const [a, b, h] = n.planes.map(([v]) => new Vector3(...v))
      if (
        Math.abs(a.dot(b)) >= 0.95 ||
        Math.abs(a.dot(h)) > 1e-5 ||
        Math.abs(b.dot(h)) > 1e-5
      ) {
        throw Error('Invalid corner planes')
      }
      continue
    }
    if (n.op === 'rollingTrace') {
      if (
        index !== 2 ||
        s.nodes.length !== 3 ||
        s.nodes[0].op !== 'revolve' ||
        s.nodes[1].op !== (n.offset > 0 ? 'union' : 'intersect') ||
        !vector(n.origin) ||
        !vector(n.tool) ||
        !vector(n.axis) ||
        !vector(n.direction) ||
        !orthonormal([new Vector3(...n.axis), new Vector3(...n.direction)]) ||
        !finite(n.radius) ||
        !finite(n.toolRadius) ||
        n.toolRadius <= 0 ||
        !finite(n.slope) ||
        Math.abs(n.slope) > 0.25 ||
        !finite(n.offset) ||
        !n.offset ||
        Math.abs(n.offset) > n.toolRadius / 4 ||
        !isArray(n.samples) ||
        n.samples.length < 6 ||
        n.samples.length > 1024 ||
        n.samples.length % 2 ||
        !n.samples.every((p) => vector(p))
      ) {
        throw Error('Invalid rolling trace')
      }
      continue
    }
    if (n.op === 'rollingBore') {
      if (
        index !== 2 ||
        s.nodes.length !== 3 ||
        s.nodes[1].op !== 'subtract' ||
        !vector(n.origin) ||
        ![n.major, n.normal, n.axis].every(
          (v) => vector(v) && Math.abs(Math.hypot(...v) - 1) < 1e-5
        ) ||
        !vector(n.semiaxes, 2) ||
        !finite(n.radius) ||
        n.radius <= 0 ||
        n.semiaxes[1] <= n.radius ||
        n.semiaxes[0] < n.semiaxes[1] ||
        Math.abs(new Vector3(...n.major).dot(new Vector3(...n.normal))) > 1e-5
      ) {
        throw Error('Invalid rolling bore')
      }
      continue
    }
    if (n.op === 'rollingUnion') {
      if (
        index !== 2 ||
        s.nodes.length !== 3 ||
        s.nodes[1].op !== 'union' ||
        !vector(n.origin) ||
        !vector(n.direction) ||
        Math.abs(Math.hypot(...n.direction) - 1) > 1e-5 ||
        !finite(n.radius) ||
        n.radius <= 0 ||
        !isArray(n.samples) ||
        n.samples.length !== 256 ||
        !n.samples.every((p) => vector(p)) ||
        !isArray(n.walls) ||
        n.walls.length !== 2 ||
        !n.walls.every(
          (w) =>
            w &&
            vector(w.offset) &&
            vector(w.axis) &&
            Math.abs(Math.hypot(...w.axis) - 1) < 1e-5 &&
            finite(w.radius) &&
            w.radius > n.radius &&
            finite(w.clearance) &&
            w.clearance > n.radius
        )
      ) {
        throw Error('Invalid rolling union')
      }
      continue
    }
    if (n.op === 'rim') {
      if (
        index === 0 ||
        !vector(n.origin) ||
        !vector(n.axis) ||
        Math.abs(Math.hypot(...n.axis) - 1) > 1e-5 ||
        !finite(n.major) ||
        !finite(n.radius) ||
        n.radius <= 0 ||
        n.major <= n.radius
      ) {
        // eslint-disable-next-line suggest-no-throw/suggest-no-throw -- Snapshot validation rejects invalid packets.
        throw Error('Invalid rounded rim')
      }
      continue
    }
    if (
      n.op === 'tube' &&
      (s.nodes.length !== 1 ||
        !finite(n.inner) ||
        !finite(n.outer) ||
        n.inner < 0 ||
        n.outer <= n.inner ||
        ![n.x, n.y, n.normal].every((a) => vector(a)) ||
        !orthonormal([n.x, n.y, n.normal].map((a) => new Vector3(...a))) ||
        !isArray(n.caps) ||
        n.caps.length !== 2 ||
        !n.caps.every(
          (c) =>
            isArray(c) &&
            c.length === 2 &&
            vector(c[0], 2) &&
            vector(c[1], 2) &&
            Math.abs(Math.hypot(...c[1]) - 1) < 1e-5
        ))
    ) {
      throw Error('Invalid circular sweep')
    }
    const turn =
      n.op === 'revolve' ||
      n.op === 'sector' ||
      n.op === 'unionRevolve' ||
      n.op === 'subtractRevolve'
    if (
      turn &&
      ((n.op === 'subtractRevolve' || n.op === 'unionRevolve'
        ? index === 0
        : index !== 0) ||
        (n.op === 'sector'
          ? s.nodes.length !== 1
          : n.op === 'revolve' &&
            s.nodes[2]?.op !== 'rollingTrace' &&
            !(s.nodes.length === 2 && s.nodes[1]?.op === 'intersect') &&
            !s.nodes.slice(1).every((node) => node?.op === 'subtract') &&
            !s.nodes
              .slice(1)
              .every(
                (node) => node?.op === 'union' || node?.op === 'unionRevolve'
              )) ||
        !vector(n.axis) ||
        Math.abs(Math.hypot(...n.axis) - 1) > 1e-5)
    ) {
      throw Error('Invalid revolution')
    }
    if (
      !vector(n.origin) ||
      (!turn &&
        n.op !== 'tube' &&
        ((!['base', 'subtract', 'union'].includes(n.op) &&
          !(
            n.op === 'intersect' &&
            index === 1 &&
            s.nodes[0]?.op === 'revolve'
          )) ||
          ![n.x, n.y, n.normal].every((a) => vector(a)) ||
          !finite(n.length))) ||
      !isArray(n.curves) ||
      !n.curves.length ||
      n.curves.length >
        (turn || n.op === 'tube' ? MAX_OTHER_CURVES : MAX_SWEEP_CURVES)
    ) {
      throw Error('Invalid field node')
    }
    if (
      (n.op === 'subtractRevolve' || n.op === 'unionRevolve') &&
      ((n.op === 'subtractRevolve' && n.curves.length !== 3) ||
        !n.curves.every(
          (c) =>
            isArray(c) &&
            c[0] === 'line' &&
            vector(c[1], 2) &&
            vector(c[2], 2) &&
            Math.min(c[1][0], c[2][0]) >= 0 &&
            Math.max(c[1][0], c[2][0]) > 0
        ))
    ) {
      throw Error(
        n.op === 'subtractRevolve'
          ? 'Invalid countersink meridian'
          : 'Invalid union meridian'
      )
    }
    if (
      n.op === 'sector' &&
      (!isArray(n.caps) ||
        n.caps.length !== 2 ||
        !n.caps.every(
          (normal) =>
            vector(normal) &&
            Math.abs(Math.hypot(...normal) - 1) <= 1e-5 &&
            Math.abs(new Vector3(...normal).dot(new Vector3(...n.axis))) < 1e-5
        ) ||
        !(
          (n.curves.length === 1 && n.curves[0]?.[0] === 'circle') ||
          (n.curves.length >= 3 &&
            n.curves.every((c, i, curves) => {
              const next = curves[(i + 1) % curves.length]
              return (
                isArray(c) &&
                c[0] === 'line' &&
                vector(c[1], 2) &&
                vector(c[2], 2) &&
                c[1][0] > 0 &&
                isArray(next) &&
                vector(next[1], 2) &&
                c[2][0] === next[1][0] &&
                c[2][1] === next[1][1]
              )
            }))
        ))
    ) {
      // eslint-disable-next-line suggest-no-throw/suggest-no-throw -- Snapshot validation rejects invalid packets.
      throw Error('Invalid sector caps or profile')
    }
    for (const c of n.curves) {
      if (!isArray(c) || !vector(c[1], 2)) {
        throw Error('Invalid curve')
      }
      if (c[0] === 'line' && vector(c[2], 2)) {
        continue
      }
      if (n.op !== 'tube' && c[0] === 'circle' && finite(c[2]) && c[2] > 0) {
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
const identityMatrix = mat4(new Matrix4())
const noSection = vec4(0)

// One row per operation. Sweeps and turns use four frame texels followed
// by pairs of curve endpoints and arc parameters. A rim uses only the frame.
function fieldRowWidth(nodes: FieldNode[]) {
  // Keep compact rows for typical parts, reserving the last two texels for bounds.
  return Math.max(
    28,
    ...nodes.map((node) =>
      node.op === 'ruledDisk' || node.op === 'helicalSweep'
        ? 7
        : node.op === 'loft' || node.op === 'subtractLoft'
          ? 6 + 2 * node.rails.length
          : node.op === 'rollingUnion' || node.op === 'rollingTrace'
            ? 8 + node.samples.length
            : node.op === 'rollingCorner' ||
                node.op === 'csgCorner' ||
                node.op === 'rim' ||
                node.op === 'rollingBore'
              ? 6
              : (node.op === 'tube' ? 8 : 6) + 2 * node.curves.length
    )
  )
}

function packBody(input: FieldBody, width = fieldRowWidth(input.nodes)) {
  const {
    body,
    bounds: [low, high],
    nodes,
  } = input
  const stride = width * 4
  const data = new Float32Array(stride * nodes.length)
  const caps = { loft: 0, subtractLoft: 0 }
  if (nodes[0]?.op === 'loft') {
    for (const span of nodes) {
      if (span.op === 'loft' || span.op === 'subtractLoft') {
        caps[span.op] = span.height
      }
    }
  }
  nodes.forEach((node, i) => {
    const row = i * stride
    if (node.op === 'helicalSweep') {
      data.set(
        [
          ...node.origin,
          node.radius,
          ...node.x,
          node.wire,
          ...node.y,
          node.angle,
          ...node.normal,
          14,
          node.rise,
        ],
        row
      )
      return
    }
    if (node.op === 'ruledDisk') {
      const [a, x, y] = node.start
      const [b, u, v] = node.end
      const first = Number(nodes[i - 1]?.op !== 'ruledDisk')
      data.set(
        [
          ...a,
          node.stepScale,
          ...x,
          first,
          ...y,
          0,
          ...b,
          12,
          ...u,
          0,
          ...v,
          0,
        ],
        row
      )
      return
    }
    if (node.op === 'loft' || node.op === 'subtractLoft') {
      data.set(
        [
          ...node.origin,
          node.height,
          ...node.x,
          node.rails.length,
          ...node.y,
          node.control,
          ...node.normal,
          node.op === 'loft' ? 10 : 13,
        ],
        row
      )
      node.rails.forEach(([a, b, c], j) => {
        data.set([...a, ...b, ...c, node.stepScale], row + 16 + 8 * j)
      })
      // Unused rail lanes carry the span start and the cap of this operand.
      const previous = nodes[i - 1]
      data[row + 23] = previous?.op === node.op ? previous.height : 0
      data[row + 31] = caps[node.op]
      return
    }
    if (node.op === 'rollingBore') {
      data.set(
        [
          ...node.origin,
          node.radius,
          ...node.major,
          node.semiaxes[0],
          ...node.axis,
          node.semiaxes[1],
          ...node.normal,
          6,
        ],
        row
      )
      return
    }
    if (node.op === 'rollingCorner' || node.op === 'csgCorner') {
      data.set([...node.origin, node.radius], row)
      node.planes.forEach(([n, w], k) => {
        data.set([...n, w], row + 4 + 4 * k)
      })
      data[row + 16] = data[row + 15]
      data[row + 15] = node.op === 'csgCorner' ? 11 : 7
      return
    }
    if (node.op === 'rollingUnion' || node.op === 'rollingTrace') {
      data.set(
        [
          ...node.origin,
          node.op === 'rollingTrace' ? node.offset : node.radius,
          ...node.direction,
          node.samples.length / 2,
        ],
        row
      )
      if (node.op === 'rollingTrace') {
        data.set(
          [
            ...node.axis,
            node.radius,
            0,
            0,
            0,
            8,
            ...node.tool,
            node.toolRadius,
            node.slope,
          ],
          row + 8
        )
      } else {
        data[row + 15] = 5
        node.walls.forEach((w, k) => {
          data.set(
            [...w.offset, w.radius, ...w.axis, w.clearance],
            row + 16 + k * 8
          )
        })
      }
      // Each pair stores a chord start and the bend coefficient of the
      // interpolating quadratic. The final chord wraps to the first point.
      const samples = node.samples
      for (let k = 0; k < samples.length; k += 2) {
        const a = samples[k],
          m = samples[k + 1],
          b = samples[(k + 2) % samples.length]
        const bend = m.map((v, j) => 4 * v - 2 * (a[j] + b[j]))
        data.set([...a, 0, ...bend, Math.hypot(...bend) / 4], row + 32 + k * 4)
      }
      return
    }
    if (node.op === 'rim') {
      data.set([...node.origin, node.radius, ...node.axis, node.major], row)
      data[row + 15] = 4
      return
    }
    const { op, origin, curves } = node
    if (op === 'tube') {
      data.set(
        [
          ...origin,
          node.outer,
          ...node.x,
          curves.length,
          ...node.y,
          node.inner,
          ...node.normal,
          9,
        ],
        row
      )
      node.caps.forEach(([end, normal], k) => {
        data.set([...end, ...normal], row + 16 + 8 * curves.length + 4 * k)
      })
    } else if (
      op === 'revolve' ||
      op === 'sector' ||
      op === 'unionRevolve' ||
      op === 'subtractRevolve'
    ) {
      data.set(origin, row)
      data[row + 7] = curves.length
      data.set(node.axis, row + 8)
      data[row + 11] =
        op === 'subtractRevolve' ? -1 : op === 'unionRevolve' ? 1 : 0
      data[row + 15] = 2
      if (op === 'sector') {
        data[row + 3] = 1
        data.set(node.caps[0], row + 4)
        data.set(node.caps[1], row + 12)
      }
    } else {
      const { x, y, normal, length } = node
      const axes = [x, y, normal].map((a) => new Vector3(...a))
      if ((i === 0) !== (op === 'base') || !length || !orthonormal(axes)) {
        throw Error('Invalid field frame or operation')
      }
      data.set(
        [
          ...origin,
          length,
          ...x,
          curves.length,
          ...y,
          op === 'subtract' ? -1 : op === 'intersect' ? 2 : 1,
          ...normal,
          0,
        ],
        row
      )
    }
    curves.forEach((c, j) => {
      const at = row + 16 + j * 8
      if (c[0] === 'circle') {
        if (curves.length === 1) {
          data.set([...c[1], c[2], 1], row + 16)
          data[row + 15] += 1
        } else {
          // The general profile loop distinguishes a full circle from an arc by radius sign.
          data.set([...c[1], -c[2]], at + 4)
        }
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
        next.curves.length !== 1 ||
        next.curves[0][0] !== 'circle' ||
        next.length !== frame.length ||
        (['x', 'y', 'normal'] as const).some((key) =>
          next[key].some((v, k) => v !== frame[key][k])
        )
      ) {
        break
      }
      const shift = new Vector3(...next.origin).sub(
        new Vector3(...frame.origin)
      )
      if (shift.dot(new Vector3(...frame.normal)) !== 0) break
      const [, center, radius] = next.curves[0]
      data.set(
        [
          center[0] + shift.dot(new Vector3(...frame.x)),
          center[1] + shift.dot(new Vector3(...frame.y)),
          radius,
          1,
        ],
        dest + 16 + count * 4
      )
      i++
      data[dest + 7]++
    }
  }
  if (used > MAX_BODY_ROWS) throw Error('Field body row limit exceeded')
  data.set(low, stride - 8)
  data.set(high, stride - 4)
  return {
    body,
    data: data.subarray(0, used * stride),
    ...(nodes.length === 1 && nodes[0].op === 'base'
      ? {
          axisAlignedBox:
            nodes[0].curves.length === 4 &&
            nodes[0].curves.every(
              (curve) =>
                curve[0] === 'line' &&
                (curve[1][0] === curve[2][0] || curve[1][1] === curve[2][1])
            ) &&
            [nodes[0].x, nodes[0].y, nodes[0].normal].every(
              (axis) => axis.filter((value) => value !== 0).length === 1
            ),
          baseSweep: {
            origin: nodes[0].origin,
            normal: nodes[0].normal,
            length: nodes[0].length,
          },
        }
      : {}),
    ...(nodes[0].op === 'loft' || nodes[0].op === 'ruledDisk'
      ? { loft: true }
      : {}),
    ...(nodes.length === 1 && nodes[0].op === 'revolve'
      ? { turn: nodes[0] }
      : {}),
    ...(nodes[0].op === 'tube'
      ? { tube: nodes[0], wallThickness: nodes[0].outer - nodes[0].inner }
      : {}),
    low,
    high,
    width,
    material: parseFieldMaterial(input.material),
  }
}

function fieldHeader(input: unknown) {
  const s = input as {
    version: number
    revision: number
    bodies: (FieldBody | FieldInstance)[]
    prototypes?: FieldPrototype[]
  }
  if (
    typeof s !== 'object' ||
    !s ||
    !Number.isSafeInteger(s.revision) ||
    s.revision < 0
  ) {
    throw Error('Invalid field snapshot')
  }
  return s
}

export function packField(input: unknown): PackedField {
  if (fieldHeader(input).version !== 1) throw Error('Unsupported field version')
  return packBody(validateBody(input as FieldBody))
}

export type PackedField = ReturnType<typeof packBody>
type PackedInstance = {
  body: string
  bounds: Bounds
  prototype: PackedField
  material?: FieldMaterial
  matrix: Matrix4
  reflected?: true
}
export type PackedFieldScene = { bodies: (PackedField | PackedInstance)[] }

export function packFieldScene(input: unknown): PackedFieldScene {
  const { version, bodies, prototypes } = fieldHeader(input)
  if (version === 1)
    return { bodies: [packBody(validateBody(input as FieldBody))] }
  if (
    version !== 2 ||
    !isArray(bodies) ||
    !bodies.length ||
    bodies.length > MAX_IMPLICIT_BODIES ||
    (prototypes !== undefined &&
      (!isArray(prototypes) || prototypes.length > MAX_IMPLICIT_BODIES))
  ) {
    throw Error('Invalid field scene')
  }

  let rows = 0
  let packedBytes = 0
  const pack = (body: FieldBody) => {
    const validated = validateBody(body)
    rows += validated.nodes.length
    if (rows > MAX_SCENE_ROWS) throw Error('Field scene row limit exceeded')
    const width = fieldRowWidth(validated.nodes)
    packedBytes +=
      width * 4 * validated.nodes.length * Float32Array.BYTES_PER_ELEMENT
    if (packedBytes > MAX_PACKED_SCENE_BYTES)
      throw Error('Field scene packed byte limit exceeded')
    return packBody(validated, width)
  }
  const packedPrototypes = new Map<string, PackedField>()
  for (const prototype of prototypes ?? []) {
    if (
      typeof prototype !== 'object' ||
      !prototype ||
      typeof prototype.id !== 'string'
    ) {
      throw Error('Invalid field prototype')
    }
    if (packedPrototypes.has(prototype.id))
      throw Error('Duplicate field prototype ID')
    packedPrototypes.set(
      prototype.id,
      pack({ ...prototype, body: prototype.id })
    )
  }

  const seen = new Set<string>()
  return {
    bodies: bodies.map((body) => {
      if (
        typeof body !== 'object' ||
        !body ||
        typeof body.body !== 'string' ||
        !body.body
      ) {
        throw Error('Invalid field body')
      }
      if (seen.has(body.body)) throw Error('Duplicate field body ID')
      seen.add(body.body)
      if (!('prototype' in body)) return pack(body)

      const prototype = packedPrototypes.get(body.prototype)
      if (!prototype || 'nodes' in body || !validBounds(body.bounds)) {
        throw Error('Invalid field instance')
      }
      return {
        body: body.body,
        bounds: body.bounds,
        prototype,
        material: parseFieldMaterial(body.material),
        matrix: rigidTransform(body.transform, body.reflected),
        reflected: body.reflected,
      }
    }),
  }
}

export function fieldMesh(input: unknown) {
  return meshFromPackedField(packField(input))
}

const marchHits = new WeakMap<Material, Node<'vec4'>>()

export function fieldMarchHit(mesh: Mesh) {
  return isArray(mesh.material) ? undefined : marchHits.get(mesh.material)
}

export function meshFromPackedField(
  { body, data, low, high, width, material: style }: PackedField,
  instance = false,
  section: Node<'vec4'> = noSection
) {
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
    side: BackSide,
    depthWrite: true,
  })
  applyFieldMaterial(material, style)
  const hit = (
    march({
      rows: texture(map),
      back: positionWorld,
      proxy: positionLocal,
      model: instance ? modelWorldMatrix : identityMatrix,
      inverseModel: instance ? modelWorldMatrixInverse : identityMatrix,
      world: cameraWorldMatrix,
      view: cameraViewMatrix,
      proj: cameraProjectionMatrix,
      section,
    }) as Node<'vec4'>
  ).toVar()
  marchHits.set(material, hit)
  material.normalNode = hit.xyz
  // An exhausted ray is a far-plane diagnostic in the reversed depth buffer.
  material.depthNode = hit.w.lessThan(0).select(0, hit.w)
  material.emissiveNode = hit.w.lessThan(0).select(vec3(10, 0, 10), vec3(0))
  material.addEventListener('dispose', () => map.dispose())
  const mesh = new Mesh(box, material)
  mesh.userData.implicitBodyId = body
  return mesh
}

export function meshFromPackedFieldScene(
  { bodies }: PackedFieldScene,
  section?: Node<'vec4'>
) {
  const resources = new Map<
    PackedField,
    {
      mesh: ReturnType<typeof meshFromPackedField>
      materials: Map<string, MeshStandardNodeMaterial>
    }
  >()
  const models = bodies.map((body) => {
    if (!('prototype' in body)) return meshFromPackedField(body, false, section)

    const key = JSON.stringify(body.material ?? null)
    let shared = resources.get(body.prototype)
    if (!shared) {
      const mesh = meshFromPackedField(
        { ...body.prototype, material: body.material },
        true,
        section
      )
      shared = { mesh, materials: new Map([[key, mesh.material]]) }
      resources.set(body.prototype, shared)
    }
    let material = shared.materials.get(key)
    if (!material) {
      // The clone shares the shader nodes and texture. Only the first
      // attached material owns texture disposal.
      material = shared.mesh.material.clone()
      const hit = marchHits.get(shared.mesh.material)
      if (hit) marchHits.set(material, hit)
      applyFieldMaterial(material, body.material)
      shared.materials.set(key, material)
    }
    const model = new Mesh(shared.mesh.geometry, material)
    model.userData.implicitBodyId = body.body
    model.matrixAutoUpdate = false
    model.matrix.copy(body.matrix)
    model.matrixWorldNeedsUpdate = true
    return model
  })
  if (models.length === 1) return models[0]
  return new Group().add(...models)
}
