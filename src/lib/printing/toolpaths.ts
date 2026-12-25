import { buildSize, type Model } from '@src/lib/printing/print'

export const features = [
  { name: 'Walls', color: '#57c4fb' },
  { name: 'Surfaces', color: '#77e2cb' },
  { name: 'Infill', color: '#ffb150' },
  { name: 'Supports', color: '#bd93ff' },
  { name: 'Bridges', color: '#f97c75' },
] as const
export const stride = 8
export interface Paths {
  segments: Float32Array
  layers: { z: number; end: number }[]
  bounds: number[]
  features: number[]
  supportLength: number
}
function featureIndex(label: string) {
  if (label === 'Custom') return -1
  if (/support|raft/i.test(label)) return 3
  if (/bridge/i.test(label)) return 4
  if (/infill/i.test(label)) return 2
  if (/surface|ironing/i.test(label)) return 1
  return 0
}

/** The plate inspector requires relative extrusion and disables arc fitting.
 * Interpret only Orca deposition moves. Startup, travel, wipe, retract, prime
 * and end macros are not geometry. Never execute commands from this stream. */
export async function toolpaths(
  bytes: Uint8Array,
  expected: number,
  model: Model,
  signal: AbortSignal
): Promise<Paths> {
  const max = buildSize(model)
  const invalid = new Error(
    'Unable to verify the toolpaths. Check the OrcaSlicer version and slice again.'
  )
  let x = NaN,
    y = NaN,
    z = NaN,
    absolute = true,
    relativeE = true
  let kind = -1,
    width = 0.42,
    height = 0.2
  let count = 0
  let supportLength = 0
  const chunks: Float32Array[] = []
  const chunkSize = 16384 * stride
  let chunk = new Float32Array(chunkSize)
  let cursor = 0
  const layers: Paths['layers'] = []
  const kinds = new Set<number>()
  let left = Infinity,
    front = Infinity,
    right = -Infinity,
    back = -Infinity

  function parse(line: string): Error | undefined {
    if (line.startsWith('; CHANGE_LAYER')) {
      if (layers.length >= expected) return invalid
      layers.push({ z: NaN, end: count })
      return
    }
    const layer = layers[layers.length - 1]
    if (line[0] === ';') {
      if (!layer) return
      if (line.startsWith('; FEATURE:'))
        kind = featureIndex(line.slice(10).trim())
      else if (line.startsWith('; Z_HEIGHT:')) layer.z = Number(line.slice(11))
      else if (line.startsWith('; LAYER_HEIGHT:'))
        height = Number(line.slice(15))
      else if (line.startsWith('; LINE_WIDTH:')) width = Number(line.slice(13))
      return
    }
    if (line[0] !== 'G' && line[0] !== 'M') return
    const comment = line.indexOf(';')
    const code = comment < 0 ? line : line.slice(0, comment)
    const cmd = code.split(' ', 1)[0].trim()
    if (cmd === 'M82') {
      relativeE = false
      return
    }
    if (cmd === 'M83') {
      relativeE = true
      return
    }
    if (cmd === 'G90') {
      absolute = true
      return
    }
    if (cmd === 'G91') {
      absolute = false
      return
    }
    if (!layer) return
    if (!['G0', 'G1', 'G2', 'G3', 'G92'].includes(cmd)) return
    const reset = cmd === 'G92'
    let nx = x,
      ny = y,
      nz = z,
      extrude = 0
    const words = /([XYZE])(-?(?:\d+(?:\.\d*)?|\.\d+))/g
    let word
    while ((word = words.exec(code)) !== null) {
      const n = Number(word[2])
      switch (word[1]) {
        case 'X':
          nx = absolute || reset ? n : x + n
          break
        case 'Y':
          ny = absolute || reset ? n : y + n
          break
        case 'Z':
          nz = absolute || reset ? n : z + n
          break
        case 'E':
          extrude = n
          break
      }
    }
    if (
      !reset &&
      kind >= 0 &&
      extrude > 0 &&
      (nx !== x || ny !== y || cmd === 'G2' || cmd === 'G3')
    ) {
      if (
        cmd !== 'G1' ||
        !relativeE ||
        !(
          x >= 0 &&
          x <= max &&
          nx >= 0 &&
          nx <= max &&
          y >= 0 &&
          y <= max &&
          ny >= 0 &&
          ny <= max &&
          nz > 0 &&
          nz <= max + 0.001 &&
          width > 0 &&
          width <= 3 &&
          height > 0 &&
          height <= 1 &&
          Math.abs(nz - layer.z) < 0.02
        )
      )
        return invalid
      if (count >= 2_000_000)
        return new Error(
          'Preview exceeds two million moves. Try fewer copies or coarser layers.'
        )
      if (cursor === chunkSize) {
        chunks.push(chunk)
        chunk = new Float32Array(chunkSize)
        cursor = 0
      }
      chunk[cursor++] = x
      chunk[cursor++] = y
      chunk[cursor++] = nx
      chunk[cursor++] = ny
      chunk[cursor++] = nz
      chunk[cursor++] = width
      chunk[cursor++] = height
      chunk[cursor++] = kind
      left = Math.min(left, x, nx)
      front = Math.min(front, y, ny)
      right = Math.max(right, x, nx)
      back = Math.max(back, y, ny)
      layer.end = ++count
      kinds.add(kind)
      if (kind === 3) supportLength += extrude
    }
    x = nx
    y = ny
    z = nz
  }

  // Yield between bounded chunks so cancellation works even on large plates.
  const decoder = new TextDecoder()
  const block = 192 * 1024
  let rest = ''
  for (let i = 0; i < bytes.length; i += block) {
    signal.throwIfAborted()
    const more = i + block < bytes.length
    const lines = (
      rest + decoder.decode(bytes.subarray(i, i + block), { stream: more })
    ).split('\n')
    rest = more ? (lines.pop() ?? '') : ''
    if (rest.length > block) return Promise.reject(invalid)
    for (const line of lines) {
      const error = parse(line)
      if (error) return Promise.reject(error)
    }
    if (more) await new Promise<void>((resolve) => setTimeout(resolve, 0))
  }
  if (
    !count ||
    layers.length !== expected ||
    layers.some(
      (layer, i) =>
        !(layer.z > (layers[i - 1]?.z ?? 0)) ||
        layer.end <= (layers[i - 1]?.end ?? 0)
    )
  )
    return Promise.reject(invalid)
  const segments = new Float32Array(count * stride)
  chunks.forEach((data, i) => segments.set(data, i * chunkSize))
  segments.set(chunk.subarray(0, cursor), chunks.length * chunkSize)
  return {
    segments,
    layers,
    bounds: [left, front, right, back],
    features: [...kinds].sort(),
    supportLength,
  }
}
