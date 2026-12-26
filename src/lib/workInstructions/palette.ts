// Median cut per shaded frame. A uniform RGB cube leaves just six gray
// levels for the metallic parts and makes curved surfaces look faceted.
type Bin = { r: number; g: number; b: number; count: number; index: number }
const channels = ['r', 'g', 'b'] as const
function bucket(bins: Bin[]) {
  let score = 0
  let split: keyof Pick<Bin, 'r' | 'g' | 'b'> = 'r'
  let count = 0
  for (const bin of bins) {
    count += bin.count
  }
  for (const c of channels) {
    let lo = 255,
      hi = 0
    for (const bin of bins) {
      lo = Math.min(lo, bin[c])
      hi = Math.max(hi, bin[c])
    }
    const spread = hi - lo
    if (spread > score) {
      score = spread
      split = c
    }
  }
  return {
    bins,
    count,
    score: bins.length < 2 ? 0 : score * Math.sqrt(count),
    split,
  }
}
export function shadedFrame(data: Uint8ClampedArray) {
  const hash = (i: number) =>
    ((data[i] >> 2) << 12) | ((data[i + 1] >> 2) << 6) | (data[i + 2] >> 2)
  const table = new Map<number, Bin>()
  for (let i = 0; i < data.length; i += 4) {
    const key = hash(i)
    let bin = table.get(key)
    if (!bin) {
      bin = { r: 0, g: 0, b: 0, count: 0, index: 0 }
      table.set(key, bin)
    }
    bin.r += data[i]
    bin.g += data[i + 1]
    bin.b += data[i + 2]
    bin.count++
  }
  for (const b of table.values()) {
    b.r /= b.count
    b.g /= b.count
    b.b /= b.count
  }
  const groups = [bucket(Array.from(table.values()))]
  while (groups.length < 256) {
    let i = 0
    for (let n = 1; n < groups.length; n++) {
      if (groups[n].score > groups[i].score) {
        i = n
      }
    }
    const { bins, score, count, split } = groups[i]
    if (!score) {
      break
    }
    bins.sort((a, b) => a[split] - b[split])
    let sum = 0,
      k = 0
    while (sum < count / 2 && k < bins.length - 1) {
      sum += bins[k++].count
    }
    groups[i] = bucket(bins.slice(0, k))
    groups.push(bucket(bins.slice(k)))
  }
  const palette = new Uint8Array(768)
  for (const [index, { bins, count }] of groups.entries()) {
    let r = 0,
      g = 0,
      b = 0
    for (const bin of bins) {
      r += bin.r * bin.count
      g += bin.g * bin.count
      b += bin.b * bin.count
      bin.index = index
    }
    palette.set(
      [Math.round(r / count), Math.round(g / count), Math.round(b / count)],
      index * 3
    )
  }
  const indices = new Uint8Array(data.length / 4)
  for (let i = 0; i < data.length; i += 4) {
    indices[i / 4] = table.get(hash(i))?.index ?? 0
  }
  return { palette, indices }
}
