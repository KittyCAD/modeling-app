// Fit-view estimate. Aim for about two pixels per cell across a 1024px
// viewport. Quantize to keep shared prototypes on one grid at each pass.
export function meshDetailPlan({ bodies }) {
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  const counts = new Map()
  for (const body of bodies) {
    const source = body.prototype ?? body
    counts.set(source, (counts.get(source) ?? 0) + 1)
    const [low, high] = body.bounds ?? [source.low, source.high]
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], low[i])
      max[i] = Math.max(max[i], high[i])
    }
  }
  const extent = Math.max(...max.map((v, i) => v - min[i]))
  const targets = new Map()
  const largeScene = bodies.length > 128
  for (const [source, copies] of counts) {
    const span = Math.max(...source.high.map((v, i) => v - source.low[i]))
    // Repeated meshes save extraction but still cost triangles on every draw.
    const goal = (512 * span) / extent
    const budget = copies > 8 ? 128 : 256
    const minimum = largeScene && source.axisAlignedBox ? 8 : 64
    targets.set(
      source,
      source.tube
        ? 256
        : Math.min(budget, Math.max(minimum, 2 ** Math.round(Math.log2(goal))))
    )
  }
  const final = Math.max(...targets.values())
  const passes = final > 64 ? [64, final] : final > 32 ? [64] : []
  function detailFor(pass) {
    return (source) => {
      const { low, high, wallThickness } = source
      // Only used if direct circular sweep tessellation declines this path.
      if (wallThickness) {
        const span = Math.max(...high.map((v, i) => v - low[i]))
        const samples = pass === 32 ? 1.15 : pass === 64 ? 1.5 : 2
        return Math.min(
          256,
          Math.max(
            Math.min(64, pass),
            Math.ceil((samples * span) / wallThickness)
          )
        )
      }
      return Math.min(targets.get(source), source.loft ? 2 * pass : pass)
    }
  }
  return { passes, detailFor }
}
