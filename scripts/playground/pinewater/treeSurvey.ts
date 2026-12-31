import { pads, shore } from './world'

// Distances are in XZ metres. Cache the static path samples once per layout,
// then rank by line of sight when the player sends Zookeeper a request.
export function treeSurvey(rows: number[][], tracks: number[][]) {
  const trees = rows.map(([x, z, h, kind], index) => {
    let clearance = Infinity
    for (const [a, b, width] of tracks) {
      clearance = Math.min(clearance, Math.hypot(x - a, z - b) - width)
    }
    return { index, x, z, h, kind, pathEdge: +clearance.toFixed(2) }
  })
  // Offer clear ground to the designer. No tree ever moves automatically.
  const open: number[][] = []
  function proposal(tree: (typeof trees)[number]) {
    for (let k = 1; k <= 12; k++) {
      for (let i = 0; i < 20; i++) {
        const yaw = i * 2.4
        const x = +(tree.x + Math.cos(yaw) * k * 0.4).toFixed(2)
        const z = +(tree.z + Math.sin(yaw) * k * 0.4).toFixed(2)
        if (
          x < shore(z) + 0.9 ||
          x >= 26 ||
          z < -10 ||
          z >= 26 ||
          (z < 2 && z > -7 && x < 10 && x > -9.7) ||
          (x > 7 && x < 14 && Math.abs(z - 5.2) < 2.3) ||
          pads.some(([a, b]) => Math.abs(a - x) < 1.4 && Math.abs(b - z) < 2) ||
          tracks.some(
            ([a, b, w]) => (a - x) ** 2 + (b - z) ** 2 < (w + 1.4) ** 2
          ) ||
          trees.some(
            (t) => t !== tree && (t.x - x) ** 2 + (t.z - z) ** 2 < 1.5 ** 2
          ) ||
          open.some(([a, b]) => (a - x) ** 2 + (b - z) ** 2 < 1.5 ** 2)
        )
          continue
        open.push([x, z])
        return [x, z, tree.h, tree.kind]
      }
    }
  }
  const pathObstructions = trees
    .filter((t) => t.pathEdge < 1.05)
    .slice(0, 16)
    .map((t) => ({
      file: 'stands.json',
      path: [t.index],
      before: rows[t.index],
      pathEdge: t.pathEdge,
      proposal: proposal(t),
    }))
  return (pos: { x: number; z: number }, yaw: number) => {
    const forwardX = -Math.sin(yaw),
      forwardZ = -Math.cos(yaw)
    const nearby = trees
      .flatMap((tree) => {
        const dx = tree.x - pos.x,
          dz = tree.z - pos.z,
          d = Math.hypot(dx, dz)
        const side = dx * forwardZ - dz * forwardX,
          along = dx * forwardX + dz * forwardZ
        if (d > 16 || (d > 3 && (along < 0 || Math.abs(side) > along * 1.2)))
          return []
        return [
          {
            file: 'stands.json',
            path: [tree.index],
            before: rows[tree.index],
            pathEdge: tree.pathEdge,
            right: +(-side).toFixed(2),
            ahead: +along.toFixed(2),
            distance: +d.toFixed(2),
          },
        ]
      })
      .sort((a, b) => a.distance - b.distance)
    return {
      row: '[x,z,height,kind], kind 0 pine or 1 hardwood. Negative pathEdge is on the trail.',
      nearby: nearby.slice(0, 10),
      pathObstructions,
    }
  }
}
