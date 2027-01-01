import { paper } from '@src/lib/workInstructions/gif'

// Walk each connected ink stroke by distance along the visible edges. As
// the drawing develops, separate arcs and holes trace at the same time.
// The table is invalidated whenever the view or the assembly changes.
export function traceLines(frame: ImageData) {
  const { width, height, data } = frame
  const pixels = width * height
  const depths = new Int32Array(pixels)
  const queue = new Uint32Array(pixels)
  const startAt = new Float32Array(pixels)
  const neighbors = [
    -1,
    1,
    width,
    -width,
    width - 1,
    width + 1,
    -width - 1,
    -width + 1,
  ]
  for (let i = 0; i < pixels; i++) {
    if (data[i * 4] <= paper[0] + 1) {
      depths[i] = -1
    }
  }
  let n = 0
  for (let i = 0; i < pixels; i++) {
    if (depths[i] !== 0) {
      continue
    }
    const first = n
    depths[i] = 1
    queue[n++] = i
    let length = 1
    for (let head = first; head < n; head++) {
      const p = queue[head]
      for (const delta of neighbors) {
        const q = p + delta
        if (depths[q] === 0) {
          depths[q] = depths[p] + 1
          length = Math.max(length, depths[q])
          queue[n++] = q
        }
      }
    }
    const cycles = Math.max(1, Math.round(length / (width * 0.103)))
    const seed = (i % 103) / 103
    for (let k = first; k < n; k++) {
      const p = queue[k]
      const d = ((depths[p] - 1) * cycles) / length
      const path = 1 - Math.abs(((d + seed * 2) % 2) - 1)
      startAt[p] = 0.06 + 0.12 * seed + path * 0.78
    }
  }
  const live = new Uint8ClampedArray(data.length)
  live.set(data)
  return (ctx: CanvasRenderingContext2D, amount: number) => {
    if (amount >= 1) {
      ctx.putImageData(frame, 0, 0)
      return
    }
    for (let i = 0; i < n; i++) {
      const p = queue[i],
        b = p * 4
      const coverage = Math.min(1, Math.max(0, (amount - startAt[p]) * 24))
      for (let ch = 0; ch < 3; ch++) {
        live[b + ch] = paper[ch] + (data[b + ch] - paper[ch]) * coverage
      }
    }
    ctx.putImageData(new ImageData(live, width, height), 0, 0)
  }
}
