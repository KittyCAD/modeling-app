import type { CamProgram } from '@src/lib/cam/types'

type Point = [number, number, number]
const axes = ['X', 'Y', 'Z'] as const
const offsets = ['I', 'J', 'K'] as const
const turn = Math.PI * 2
const previewLimit = 'This CAM program is too large to preview.'

/** Read the motion in a generated program and return segment pairs in STEP millimeters. */
export function parseCamToolpath(
  source: string,
  { rotateX, rotateY }: Pick<CamProgram, 'rotateX' | 'rotateY'>
): Float32Array<ArrayBuffer> | Error {
  let positions = new Float32Array(6 * 1024)
  let length = 0
  let point: Point = [NaN, NaN, NaN]
  let motion = 0
  let unit = 1
  let incremental = false
  let absoluteCenter = false
  let plane: Point = [0, 1, 2]
  let retractToInitial = true
  let drillCycle:
    | { depth: number; retract: number; initial: number }
    | undefined
  // The machining setup rotated the STEP about X and then Y, around the origin.
  const xAngle = (-rotateX * Math.PI) / 180
  const yAngle = (-rotateY * Math.PI) / 180
  const cosX = Math.cos(xAngle)
  const sinX = Math.sin(xAngle)
  const cosY = Math.cos(yAngle)
  const sinY = Math.sin(yAngle)
  const lines = source.split(/\r?\n/)

  function appendPoint([x, y, z]: Point) {
    const afterY = z * cosY - x * sinY
    positions[length++] = x * cosY + z * sinY
    positions[length++] = y * cosX - afterY * sinX
    positions[length++] = y * sinX + afterY * cosX
  }

  function segment(start: Point, end: Point) {
    if (start.every((coordinate, axis) => coordinate === end[axis])) return true
    if (length === positions.length) {
      if (length >= 6 * 1024 * 4096) return false
      const expanded = new Float32Array(length * 2)
      expanded.set(positions)
      positions = expanded
    }
    appendPoint(start)
    appendPoint(end)
    return true
  }

  for (const [index, line] of lines.entries()) {
    const block = line.replace(/\([^)]*\)|;.*/g, '').toUpperCase()
    const words = new Map<string, number>()
    let endsProgram = false
    let dwell = false
    for (const [, letter, value] of block.matchAll(
      /([A-Z])\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))/g
    )) {
      const code = Number(value)
      if (letter === 'M' && (code === 2 || code === 30)) endsProgram = true
      if (letter !== 'G') {
        words.set(letter, code)
        continue
      }

      switch (code) {
        case 0:
        case 1:
        case 2:
        case 3:
        case 80:
          drillCycle = undefined
          motion = code
          break
        case 81:
        case 82:
        case 83:
          motion = code
          break
        case 4:
          dwell = true
          break
        case 17:
          plane = [0, 1, 2]
          break
        case 18:
          plane = [2, 0, 1]
          break
        case 19:
          plane = [1, 2, 0]
          break
        case 20:
        case 21:
          unit = code === 20 ? 25.4 : 1
          break
        case 90:
        case 91:
          incremental = code === 91
          break
        case 90.1:
        case 91.1:
          absoluteCenter = code === 90.1
          break
        case 40:
        case 43:
        case 49:
        case 54:
        case 61:
        case 61.1:
        case 64:
        case 94:
          break
        case 98:
        case 99:
          retractToInitial = code === 98
          break
        default:
          return new Error(
            `Unsupported CAM command G${code} on line ${index + 1}.`
          )
      }
    }

    if (!dwell && motion !== 80) {
      const arc = motion === 2 || motion === 3
      const hasArcCenter =
        offsets.some((offset) => words.has(offset)) || words.has('R')
      if (axes.some((axis) => words.has(axis)) || (arc && hasArcCenter)) {
        const next = axes.map((axis, i) => {
          const word = words.get(axis)
          return word === undefined
            ? point[i]
            : word * unit + (incremental ? point[i] : 0)
        }) as Point
        if (motion >= 81 && point.every(Number.isFinite)) {
          drillCycle = {
            depth: words.has('Z') ? next[2] : (drillCycle?.depth ?? NaN),
            retract: words.has('R')
              ? (words.get('R') ?? NaN) * unit
              : (drillCycle?.retract ?? NaN),
            initial: drillCycle?.initial ?? point[2],
          }
          const { depth, retract, initial } = drillCycle
          if (
            incremental ||
            plane[2] !== 2 ||
            !Number.isFinite(depth) ||
            !Number.isFinite(retract) ||
            depth > retract ||
            (words.get('L') ?? 1) !== 1
          ) {
            return new Error(
              `Unsupported CAM drill cycle on line ${index + 1}.`
            )
          }
          const approachZ = Math.max(point[2], retract)
          const aboveStart: Point = [point[0], point[1], approachZ]
          const aboveHole: Point = [next[0], next[1], approachZ]
          const entry: Point = [next[0], next[1], retract]
          const bottom: Point = [next[0], next[1], depth]
          const exit: Point = [
            next[0],
            next[1],
            retractToInitial ? Math.max(initial, retract) : retract,
          ]
          // Peck moves retrace the same drill axis, so the full plunge and retract show their shared path.
          if (
            !segment(point, aboveStart) ||
            !segment(aboveStart, aboveHole) ||
            !segment(aboveHole, entry) ||
            !segment(entry, bottom) ||
            !segment(bottom, exit)
          )
            return new Error(previewLimit)
          point = exit
          if (endsProgram) break
          continue
        }

        if (point.every(Number.isFinite) && next.every(Number.isFinite)) {
          if (arc) {
            const center = arcCenter(
              point,
              next,
              plane,
              words,
              unit,
              motion === 2,
              absoluteCenter
            )
            if (!center)
              return new Error(`Invalid CAM arc on line ${index + 1}.`)
            if (!appendArc(point, next, plane, center, motion === 2, segment))
              return new Error(previewLimit)
          } else {
            if (!segment(point, next)) return new Error(previewLimit)
          }
        }
        point = next
      }
    }
    if (endsProgram) break
  }
  return positions.slice(0, length)
}

function arcCenter(
  start: Point,
  end: Point,
  [u, v]: Point,
  words: ReadonlyMap<string, number>,
  unit: number,
  clockwise: boolean,
  absolute: boolean
): [number, number] | undefined {
  const radiusWord = words.get('R')
  if (radiusWord !== undefined) {
    const radius = radiusWord * unit
    const du = end[u] - start[u]
    const dv = end[v] - start[v]
    const chord = Math.hypot(du, dv)
    if (!chord || chord > 2 * Math.abs(radius) + 0.002) return
    const majorArc = radius < 0
    const side = clockwise === majorArc ? 1 : -1
    const height = Math.sqrt(Math.max(0, radius ** 2 - chord ** 2 / 4))
    return [
      start[u] + du / 2 - (side * dv * height) / chord,
      start[v] + dv / 2 + (side * du * height) / chord,
    ]
  }
  const i = words.get(offsets[u])
  const j = words.get(offsets[v])
  if (i === undefined && j === undefined) return
  const cu = i === undefined ? start[u] : i * unit + (absolute ? 0 : start[u])
  const cv = j === undefined ? start[v] : j * unit + (absolute ? 0 : start[v])
  if (!Number.isFinite(cu) || !Number.isFinite(cv)) return
  if (cu === start[u] && cv === start[v]) return
  return [cu, cv]
}

function appendArc(
  start: Point,
  end: Point,
  [u, v, w]: Point,
  [cu, cv]: [number, number],
  clockwise: boolean,
  segment: (start: Point, end: Point) => boolean
) {
  const startAngle = Math.atan2(start[v] - cv, start[u] - cu)
  const endAngle = Math.atan2(end[v] - cv, end[u] - cu)
  let sweep = endAngle - startAngle
  if (clockwise && sweep >= 0) sweep -= turn
  if (!clockwise && sweep <= 0) sweep += turn
  const radius = Math.hypot(start[u] - cu, start[v] - cv)
  const maxAngle = Math.min(
    Math.PI / 18,
    2 * Math.acos(Math.max(-1, 1 - 0.05 / radius))
  )
  const steps = Math.max(2, Math.ceil(Math.abs(sweep) / maxAngle))
  if (!Number.isFinite(steps)) return false
  let previous = start
  for (let i = 1; i < steps; i++) {
    const fraction = i / steps
    const angle = startAngle + sweep * fraction
    const point: Point = [0, 0, 0]
    point[u] = cu + radius * Math.cos(angle)
    point[v] = cv + radius * Math.sin(angle)
    point[w] = start[w] + (end[w] - start[w]) * fraction
    if (!segment(previous, point)) return false
    previous = point
  }
  return segment(previous, end)
}
