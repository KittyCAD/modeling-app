import { createKeeper } from '@src/lib/playground/warehouse/keeper'
import type { Obstacle, Pose } from '@src/lib/playground/warehouse/site'
import type * as T from 'three'

type Point = Pick<Pose, 'x' | 'y'>
const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y)

type Floor = {
  walkable: (x: number, y: number, walls: Obstacle[]) => boolean
  grade?: (x: number, y: number) => number
  offsetAngle: (x: number, y: number) => number
  followDistance?: number
}

export function shiftGuide(
  scene: T.Scene,
  walls: Obstacle[],
  start: Pose,
  { walkable, grade, offsetAngle, followDistance = 3 }: Floor
) {
  const keeper = createKeeper(scene)
  const position: Point = { x: start.x, y: start.y }
  const trail: Point[] = []
  let following = true
  let elapsed = 0
  let greeting = 'wave'
  let greetingUntil = 3.6
  let presentUntil = 0

  function clearPath(from: Point, to: Point) {
    const steps = Math.ceil(distance(from, to) / 0.19)
    for (let i = 1; i <= steps; i++) {
      if (
        !walkable(
          from.x + ((to.x - from.x) * i) / steps,
          from.y + ((to.y - from.y) * i) / steps,
          walls
        )
      )
        return false
    }
    return true
  }
  function place(pose: Pose) {
    if (!following) return
    trail.length = 0
    // Prefer a place just off the sightline. Tight landings may have a desk,
    // conveyor or the user's machine immediately ahead.
    for (const [angle, radius] of [
      [offsetAngle(pose.x, pose.y), followDistance - 0.08],
      [-0.5, 2.85],
      [0.74, 2.34],
      [-0.74, 2.34],
      [1.57, 1.3],
      [-1.57, 1.3],
      [3.14, 1.4],
    ]) {
      const at = {
        x: pose.x - Math.sin(pose.yaw + angle) * radius,
        y: pose.y + Math.cos(pose.yaw + angle) * radius,
      }
      if (clearPath(pose, at)) {
        Object.assign(position, at)
        break
      }
    }
    trail.push({ x: pose.x, y: pose.y })
    presentUntil = elapsed + 2.5
  }
  place(start)

  function advance(pose: Pose, dt: number) {
    // Follow the path the player actually walked through doors and around stock.
    const last = trail[trail.length - 1]
    if (!last || distance(last, pose) > 0.18)
      trail.push({ x: pose.x, y: pose.y })
    if (trail.length > 160) place(pose)
    if (
      distance(position, pose) < followDistance &&
      clearPath(position, pose)
    ) {
      trail.length = 0
      trail.push({ x: pose.x, y: pose.y })
      return false
    }
    while (trail.length > 1 && distance(position, trail[0]) < 0.12)
      trail.shift()
    const goal = trail[0]
    const fraction = Math.min(
      1,
      (dt * (trail.length > 19 ? 5.8 : 3.4)) /
        Math.max(0.001, distance(position, goal))
    )
    const next = {
      x: position.x + (goal.x - position.x) * fraction,
      y: position.y + (goal.y - position.y) * fraction,
    }
    if (!walkable(next.x, next.y, walls)) {
      place(pose)
      return false
    }
    Object.assign(position, next)
    return true
  }
  function command(action: string, pose: Pose) {
    if (action === 'wave' || action === 'salute') {
      greeting = action
      greetingUntil = elapsed + (action === 'salute' ? 2 : 3.3)
      presentUntil = 0
      return action === 'salute' ? 'Saluting.' : 'Waving.'
    }
    if (action !== 'stay' && action !== 'follow' && action !== 'follow me')
      return 'Try follow, stay, wave or salute.'
    following = action !== 'stay'
    if (following) place(pose)
    return following ? 'Following you.' : 'Waiting here.'
  }
  return {
    root: keeper.root,
    materialReady: keeper.materialReady,
    dispose: keeper.dispose,
    place,
    command,
    view: () => ({
      ...position,
      following,
      outfit: keeper.root.userData.outfit,
    }),
    restore(pose: Pose, saved?: Point & { following: boolean }) {
      following = true
      place(pose)
      if (
        saved &&
        walkable(saved.x, saved.y, walls) &&
        (saved.following === false || clearPath(saved, pose))
      ) {
        position.x = saved.x
        position.y = saved.y
        following = saved.following !== false
      }
      greetingUntil = presentUntil = 0
    },
    update(dt: number, pose: Pose, eye: T.Vector3) {
      elapsed += dt
      const moved = following && advance(pose, dt)
      keeper.root.position.set(position.x, 0, -position.y)
      keeper.animate(
        elapsed,
        dt,
        eye,
        moved,
        false,
        grade?.(position.x, position.y) ?? 0,
        elapsed < greetingUntil
          ? greeting
          : elapsed < presentUntil
            ? 'present'
            : 'idle'
      )
    },
  }
}
