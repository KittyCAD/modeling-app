import { canWalk, type Wall } from '@src/lib/playground/world'

type Point = { x: number; z: number }
export const distance = (p: Point, q: Point) => Math.hypot(q.x - p.x, q.z - p.z)
export function clearPath(from: Point, to: Point, walls: Wall[]) {
  const steps = Math.max(1, Math.ceil(distance(from, to) / 0.16))
  for (let i = 1; i <= steps; i++) {
    if (
      !canWalk(
        from.x + ((to.x - from.x) * i) / steps,
        from.z + ((to.z - from.z) * i) / steps,
        walls
      )
    )
      return false
  }
  return true
}

// A short walking route around furniture, door jambs and trees. Trim zigzags
// with the same collision test used by keyboard movement.
export function route(from: Point, to: Point, walls: Wall[]): Point[] {
  if (clearPath(from, to, walls)) return [to]
  const step = 0.4
  const queue: Point[] = [{ x: from.x, z: from.z }]
  const parent = [-1]
  const seen = new Set<number>()
  let best = 0
  for (let i = 0; i < queue.length; i++) {
    const p = queue[i]
    if (distance(p, to) < distance(queue[best], to)) best = i
    if (distance(p, to) < 0.58 && clearPath(p, to, walls)) {
      best = queue.length
      queue.push(to)
      parent.push(i)
      break
    }
    for (const [dx, dz] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const x = p.x + dx * step,
        z = p.z + dz * step
      const key = Math.round(x / step) * 256 + Math.round(z / step)
      if (seen.has(key)) continue
      // A short step from the bank to the pier can still cross water.
      if (!clearPath(p, { x, z }, walls)) continue
      seen.add(key)
      queue.push({ x, z })
      parent.push(i)
    }
  }
  const path = []
  while (best > 0) {
    path.push(queue[best])
    let next = parent[best]
    while (next > 0 && clearPath(queue[parent[next]], queue[best], walls))
      next = parent[next]
    best = next
  }
  return path.reverse()
}
