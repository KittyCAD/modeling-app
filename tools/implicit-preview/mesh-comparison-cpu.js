// CPU control for packed sweeps, turns and planar corner blends.
// The GPU path uses the complete production evaluator.
export function sampleCpu({ data, width }, { low, step, cells }) {
  const stride = width * 4
  for (let row = 0; row < data.length; row += stride) {
    const type = data[row + 15]
    if (type > 3 && type !== 7 && type !== 11)
      throw Error('CPU comparison supports only sweeps, turns and corners')
  }
  const [nx, ny, nz] = cells
  const values = new Float32Array((nx + 1) * (ny + 1) * (nz + 1))
  let index = 0
  for (let z = 0; z <= nz; z++) {
    for (let y = 0; y <= ny; y++) {
      for (let x = 0; x <= nx; x++) {
        values[index++] = evaluate(
          data,
          stride,
          low[0] + step[0] * x,
          low[1] + step[1] * y,
          low[2] + step[2] * z
        )
      }
    }
  }
  return values
}

function evaluate(data, stride, px, py, pz) {
  let result = 1e10
  for (let row = 0; row < data.length; row += stride) {
    const vx = px - data[row]
    const vy = py - data[row + 1]
    const vz = pz - data[row + 2]
    const axisX = data[row + 8]
    const axisY = data[row + 9]
    const axisZ = data[row + 10]
    const ax = vx * data[row + 4] + vy * data[row + 5] + vz * data[row + 6]
    const ay = vx * axisX + vy * axisY + vz * axisZ
    const az = vx * data[row + 12] + vy * data[row + 13] + vz * data[row + 14]
    const type = data[row + 15]
    if (type === 7 || type === 11) {
      const cosine =
        data[row + 4] * axisX + data[row + 5] * axisY + data[row + 6] * axisZ
      result = cornerDistance(
        ax - data[row + 7],
        ay - data[row + 11],
        az - data[row + 16],
        cosine,
        data[row + 3],
        result,
        type === 11
      )
      continue
    }
    const turn = type >= 2
    const qx = turn
      ? Math.hypot(
          vy * axisZ - vz * axisY,
          vz * axisX - vx * axisZ,
          vx * axisY - vy * axisX
        )
      : ax
    const length = data[row + 3]
    const profile = profileDistance(
      data,
      row + 16,
      data[row + 7],
      type % 2 === 1,
      qx,
      ay
    )
    if (turn) {
      if (length === 1) return Math.max(profile, ax, az)
      result =
        data[row + 11] < 0
          ? Math.max(result, -profile)
          : Math.min(result, profile)
    } else {
      const h = Math.abs(az - length / 2) - Math.abs(length) / 2
      const distance =
        Math.hypot(Math.max(profile, 0), Math.max(h, 0)) +
        Math.min(Math.max(profile, h), 0)
      const operation = data[row + 11]
      if (operation === 2) result = Math.max(result, distance)
      else if (operation < 0) result = Math.max(result, -distance)
      else result = Math.min(result, distance)
    }
  }
  return result
}

function cornerDistance(a, b, h, cosine, radius, sharp, csg) {
  if (Math.max(a, b, h) <= 0) return sharp
  let planar = 0
  if (a > 0 && b <= cosine * a) planar = a * a
  else if (b > 0 && a <= cosine * b) planar = b * b
  else if (Math.max(a, b) > 0) {
    planar = (a * a + b * b - 2 * cosine * a * b) / (1 - cosine * cosine)
  }
  const cap = Math.max(h, 0) ** 2
  const squared = csg
    ? Math.max(planar, Math.max(a, b, 0) ** 2 + cap)
    : planar + cap
  return Math.max(sharp, Math.sqrt(squared) - radius)
}

function profileDistance(data, offset, count, circles, x, y) {
  let distance = 1e10
  let inside = false
  for (let i = 0; i < count; i++) {
    const k = offset + i * (circles ? 4 : 8)
    if (circles) {
      distance = Math.min(
        distance,
        Math.hypot(x - data[k], y - data[k + 1]) - data[k + 2]
      )
      continue
    }
    const [ax, ay, bx, by, cx, cy, radius, side] = data.subarray(k, k + 8)
    const crosses = ay > y !== by > y
    if (radius < 0) {
      const signed = Math.hypot(x - cx, y - cy) + radius
      distance = Math.min(distance, Math.abs(signed))
      if (signed < 0) inside = !inside
    } else if (radius > 0) {
      const u = x - cx
      const v = y - cy
      const r = Math.hypot(u, v)
      const nearX = cx + (radius * u) / Math.max(r, 1e-10)
      const nearY = cy + (radius * v) / Math.max(r, 1e-10)
      const epsilon = 0.00001
      const onArc =
        r > 0 &&
        nearX >= Math.min(ax, bx) - epsilon &&
        nearX <= Math.max(ax, bx) + epsilon &&
        nearY >= Math.min(ay, by) - epsilon &&
        nearY <= Math.max(ay, by) + epsilon
      distance = Math.min(
        distance,
        onArc
          ? Math.abs(r - radius)
          : Math.min(Math.hypot(x - ax, y - ay), Math.hypot(x - bx, y - by))
      )
      if (crosses && u < side * Math.sqrt(Math.max(0, radius * radius - v * v)))
        inside = !inside
    } else {
      const dx = bx - ax
      const dy = by - ay
      const t = Math.min(
        1,
        Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy))
      )
      distance = Math.min(
        distance,
        Math.hypot(x - ax - t * dx, y - ay - t * dy)
      )
      if (crosses && x < ax + ((y - ay) * dx) / dy) inside = !inside
    }
  }
  return inside ? -distance : distance
}
