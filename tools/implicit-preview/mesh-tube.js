import { BufferGeometry, Float32BufferAttribute, Vector2, Vector3 } from 'three'

const tau = 2 * Math.PI
// The snapshot reconstructs arc endpoints from the solved angle and radius.
const joinDistance = 1e-4
const joinAngle = 0.004

function isVector(value, length) {
  return (
    Array.isArray(value) &&
    value.length === length &&
    value.every(Number.isFinite)
  )
}

function mergeArcSplits(curves) {
  const merged = []
  for (const curve of curves) {
    if (!Array.isArray(curve) || !isVector(curve[1], 2)) return null
    const [kind, center, radius, start, sweep] = curve
    const prior = merged.at(-1)
    if (
      kind === 'arc' &&
      prior?.[0] === 'arc' &&
      radius === prior[2] &&
      center[0] === prior[1][0] &&
      center[1] === prior[1][1] &&
      Math.sign(sweep) === Math.sign(prior[4]) &&
      Math.abs(start - (prior[3] + prior[4])) < 1e-10
    ) {
      prior[4] += sweep
    } else {
      merged.push([...curve])
    }
  }
  return merged
}

function sampleCurve([kind, start, end, angle, sweep], outer, detail) {
  if (kind === 'line' && isVector(end, 2)) {
    const a = new Vector2(...start)
    const b = new Vector2(...end)
    const tangent = b.clone().sub(a).normalize()
    if (tangent.lengthSq() === 0) return null
    return [
      { center: a, tangent: tangent.clone() },
      { center: b, tangent },
    ]
  }
  const radius = end
  if (
    kind !== 'arc' ||
    ![radius, angle, sweep].every(Number.isFinite) ||
    radius <= outer ||
    sweep === 0 ||
    Math.abs(sweep) >= tau
  ) {
    return null
  }
  const sagitta = outer / detail
  const step = Math.min(
    Math.PI / 12,
    4 * Math.asin(Math.sqrt(sagitta / (2 * (radius + outer))))
  )
  const segments = Math.min(1024, Math.ceil(Math.abs(sweep) / step))
  const direction = Math.sign(sweep)
  return Array.from({ length: segments + 1 }, (_, i) => {
    const theta = angle + (sweep * i) / segments
    const u = Math.cos(theta)
    const v = Math.sin(theta)
    return {
      center: new Vector2(start[0] + radius * u, start[1] + radius * v),
      tangent: new Vector2(-direction * v, direction * u),
    }
  })
}

function samplePath(tube, detail) {
  const curves = mergeArcSplits(tube.curves)
  if (!curves?.length) return null
  const path = []
  for (const curve of curves) {
    const samples = sampleCurve(curve, tube.outer, detail)
    if (!samples) return null
    const join = path.at(-1)
    if (join) {
      const start = samples.shift()
      if (
        join.center.distanceTo(start.center) > joinDistance ||
        join.tangent.distanceTo(start.tangent) > joinAngle
      ) {
        return null
      }
      join.center.lerp(start.center, 0.5)
      join.tangent.add(start.tangent).normalize()
    }
    path.push(...samples)
  }
  for (const [cap, end, sign] of [
    [tube.caps[0], path[0], -1],
    [tube.caps[1], path.at(-1), 1],
  ]) {
    if (
      !Array.isArray(cap) ||
      cap.length !== 2 ||
      !cap.every((value) => isVector(value, 2))
    ) {
      return null
    }
    const center = new Vector2(...cap[0])
    const tangent = new Vector2(...cap[1]).normalize().multiplyScalar(sign)
    if (
      end.center.distanceTo(center) > joinDistance ||
      end.tangent.distanceTo(tangent) > joinAngle
    ) {
      return null
    }
    end.center = center
    end.tangent = tangent
  }
  return path
}

export function tubeGeometry(tube, resolution) {
  if (
    tube?.op !== 'tube' ||
    ![tube.origin, tube.x, tube.y, tube.normal].every((v) => isVector(v, 3)) ||
    ![tube.outer, tube.inner, resolution].every(Number.isFinite) ||
    tube.inner < 0 ||
    tube.outer <= tube.inner ||
    resolution < 1 ||
    !Array.isArray(tube.curves) ||
    !Array.isArray(tube.caps) ||
    tube.caps.length !== 2
  ) {
    return null
  }

  const detail = Math.max(16, Math.min(256, Math.round(resolution)))
  const sides = Math.min(detail, 128)
  const path = samplePath(tube, detail)
  if (!path) return null

  const origin = new Vector3(...tube.origin)
  const x = new Vector3(...tube.x)
  const y = new Vector3(...tube.y)
  const normal = new Vector3(...tube.normal)
  const axes = [x, y, normal]
  if (
    axes.some((a, i) =>
      axes.some((b, j) => Math.abs(a.dot(b) - Number(i === j)) > 1e-5)
    )
  ) {
    return null
  }
  const reflected = new Vector3().crossVectors(x, y).dot(normal) < 0
  const fromPlane = (u, v) => x.clone().multiplyScalar(u).addScaledVector(y, v)
  const angles = Array.from({ length: sides }, (_, i) => {
    const angle = (tau * i) / sides
    return [Math.cos(angle), Math.sin(angle)]
  })
  const positions = []
  const normals = []
  const indices = []
  const hollow = tube.inner > 0
  const shellSize = sides * path.length
  const addVertex = (point, vertexNormal) => {
    const index = positions.length / 3
    positions.push(point.x, point.y, point.z)
    normals.push(vertexNormal.x, vertexNormal.y, vertexNormal.z)
    return index
  }
  const addTriangle = (a, b, c, reverse) => {
    indices.push(
      a,
      reverse === reflected ? b : c,
      reverse === reflected ? c : b
    )
  }

  for (const [radius, inside] of [
    [tube.outer, false],
    ...(hollow ? [[tube.inner, true]] : []),
  ]) {
    const offset = positions.length / 3
    for (const { center, tangent } of path) {
      const point = fromPlane(center.x, center.y).add(origin)
      const left = fromPlane(-tangent.y, tangent.x)
      for (const [u, v] of angles) {
        const radial = left.clone().multiplyScalar(u).addScaledVector(normal, v)
        addVertex(
          point.clone().addScaledVector(radial, radius),
          radial.normalize().multiplyScalar(inside ? -1 : 1)
        )
      }
    }
    for (let ring = 0; ring < path.length - 1; ring++) {
      const base = offset + ring * sides
      for (let side = 0; side < sides; side++) {
        const a = base + side
        const b = base + ((side + 1) % sides)
        addTriangle(a, b, a + sides, inside)
        addTriangle(b, b + sides, a + sides, inside)
      }
    }
  }

  for (const [ring, atStart] of [
    [0, true],
    [path.length - 1, false],
  ]) {
    const { center, tangent } = path[ring]
    const capNormal = fromPlane(tangent.x, tangent.y)
      .normalize()
      .multiplyScalar(atStart ? -1 : 1)
    const outer = positions.length / 3
    const point = new Vector3()
    for (const offset of hollow ? [0, shellSize] : [0]) {
      for (let side = 0; side < sides; side++) {
        point.fromArray(positions, 3 * (offset + ring * sides + side))
        addVertex(point, capNormal)
      }
    }
    const inner = outer + sides
    if (!hollow) addVertex(fromPlane(center.x, center.y).add(origin), capNormal)
    for (let side = 0; side < sides; side++) {
      const next = (side + 1) % sides
      const inside = hollow ? inner + side : inner
      addTriangle(outer + side, outer + next, inside, atStart)
      if (hollow) addTriangle(outer + next, inner + next, inside, atStart)
    }
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3))
  geometry.setIndex(indices)
  return geometry
}
