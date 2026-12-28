import { orbitSpherically } from '@src/clientSideScene/sphericalOrbit'
import { Group, MathUtils, type Quaternion, Vector2, Vector3 } from 'three'
import type { AssemblyModule } from '@src/lib/kcl/assemblyMap/importGraph'

export interface PartModel {
  owner: Group
  center: Vector3
  span: number
}
type Poses = Map<AssemblyModule, Group>
type Step = {
  node: AssemblyModule
  before: Poses
  packed: Poses
  frame: Vector2
}
const homeSize = 360
const flightDuration = 650

const partUp = new Vector3(0, 1, 0)
const screenRight = new Vector3(1, 0, 0)

export function startPartOrbit(part: Group, viewport: HTMLElement) {
  const inverted = partUp.clone().applyQuaternion(part.quaternion).y < 0
  const delta = new Vector2()
  return (dx: number, dy: number) => {
    // Rotating the part in place is the inverse of orbiting its camera.
    const rotation = part.quaternion.invert()
    orbitSpherically(rotation, partUp, delta.set(dx, dy), viewport, inverted)
    rotation.invert()
  }
}

function orbitAngles(rotation: Quaternion) {
  const up = partUp.clone().applyQuaternion(rotation)
  const right = screenRight.clone().applyQuaternion(rotation.clone().invert())
  return { pitch: Math.atan2(up.z, up.y), yaw: Math.atan2(right.z, right.x) }
}

function mixAngle(from: number, to: number, t: number) {
  return from + t * Math.atan2(Math.sin(to - from), Math.cos(to - from))
}

function pose(position: Vector3, rotation: Quaternion, scale: number) {
  const result = new Group()
  result.position.copy(position)
  result.quaternion.copy(rotation)
  result.scale.setScalar(scale)
  return result
}
function copyPoses(poses: Poses) {
  return new Map(
    [...poses].map(([node, object]) => [node, object.clone(false)])
  )
}

function packedReturnPoses(steps: Step[]) {
  const first = steps[0]
  const targets = new Map(first.before)
  targets.delete(first.node)
  for (const [node, part] of first.packed) targets.set(node, part)
  for (const step of steps.slice(1)) {
    const displayed = step.before.get(step.node)!
    const installed = targets.get(step.node)!
    displayed.updateMatrix()
    installed.updateMatrix()
    const intoAncestor = displayed.matrix
      .clone()
      .invert()
      .premultiply(installed.matrix)
    targets.delete(step.node)
    for (const [node, part] of step.packed) {
      const target = part.clone(false)
      target.applyMatrix4(intoAncestor)
      targets.set(node, target)
    }
  }
  return targets
}
function mix(out: Group, from: Group, to: Group, t: number) {
  out.position.lerpVectors(from.position, to.position, t)
  if (from.quaternion.equals(to.quaternion)) {
    out.quaternion.copy(from.quaternion)
  } else {
    // Reassembling a rotated child must also keep the vertical in the screen's YZ plane.
    const start = orbitAngles(from.quaternion)
    const end = orbitAngles(to.quaternion)
    out.rotation.set(
      mixAngle(start.pitch, end.pitch, t),
      mixAngle(start.yaw, end.yaw, t),
      0,
      'XYZ'
    )
  }
  out.scale.lerpVectors(from.scale, to.scale, t)
}

// Both bounds come from the assembled model, in the same coordinate frame.
function separate(
  parent: PartModel,
  origin: Group,
  parts: [AssemblyModule, PartModel][]
) {
  const packed: Poses = new Map()
  const spread: Poses = new Map()
  const points = parts.map(([node, part], i) => {
    const offset = part.center
      .clone()
      .sub(parent.center)
      .multiplyScalar(origin.scale.x)
      .applyQuaternion(origin.quaternion)
    const angle = (i / parts.length) * Math.PI * 2
    const size = MathUtils.clamp((homeSize * part.span) / parent.span, 80, 200)
    packed.set(
      node,
      pose(
        origin.position.clone().add(offset),
        origin.quaternion,
        origin.scale.x
      )
    )
    return {
      node,
      part,
      size,
      x: offset.x * 2,
      y: offset.y * 2,
      seedX: Math.cos(angle),
      seedY: Math.sin(angle),
    }
  })
  // Separate projected silhouettes, including coaxial parts that share a centroid.
  for (let pass = 0; pass < 48; pass++) {
    let moved = false
    for (let i = 0; i < points.length; i++) {
      const a = points[i]
      for (let j = i + 1; j < points.length; j++) {
        const b = points[j]
        let dx = b.x - a.x,
          dy = b.y - a.y
        const distance = Math.hypot(dx, dy)
        const gap = (a.size + b.size) / 2 + 42 - distance
        if (gap <= 0.1) continue
        if (distance < 0.1) {
          dx = b.seedX - a.seedX
          dy = b.seedY - a.seedY
        }
        const scale = gap / (2 * (Math.hypot(dx, dy) || 1))
        a.x -= dx * scale
        a.y -= dy * scale
        b.x += dx * scale
        b.y += dy * scale
        moved = true
      }
    }
    if (!moved) break
  }
  const minX = Math.min(...points.map((p) => p.x - p.size / 2))
  const maxX = Math.max(...points.map((p) => p.x + p.size / 2))
  const minY = Math.min(...points.map((p) => p.y - p.size / 2))
  const maxY = Math.max(...points.map((p) => p.y + p.size / 2))
  const fit = Math.min(1.6, 760 / (maxX - minX), 470 / (maxY - minY))
  for (const { node, part, x, y, size } of points) {
    spread.set(
      node,
      pose(
        new Vector3(
          (x - (minX + maxX) / 2) * fit,
          (y - (minY + maxY) / 2) * fit,
          0
        ),
        origin.quaternion,
        (size * fit) / part.span
      )
    )
  }
  const frame = new Vector2(maxX - minX, maxY - minY).multiplyScalar(fit)
  return { packed, spread, frame }
}

export class ExplodedAssembly {
  readonly poses: Poses = new Map()
  readonly steps: Step[] = []
  private frame = new Vector2(homeSize, homeSize)
  private flight?: {
    start: number
    from: Poses
    to: Poses
    final: Poses
    fromFrame: Vector2
    toFrame: Vector2
    returning?: Step[]
  }
  constructor(
    readonly root: AssemblyModule,
    private models: Map<AssemblyModule, PartModel>
  ) {
    this.showRoot()
  }
  get moving() {
    return !!this.flight
  }
  fitScale(width: number, height: number) {
    // Leave room for labels without changing the framing when a part rotates.
    const inset = Math.min(42, width / 10, height / 10)
    return Math.min(
      (width - 2 * inset) / this.frame.x,
      (height - 2 * inset) / this.frame.y
    )
  }
  get trail() {
    return [
      this.root,
      ...this.steps
        .map((step) => step.node)
        .filter((node, i) => i > 0 || node !== this.root),
    ]
  }
  showRoot() {
    const part = this.models.get(this.root)
    if (!part || this.poses.size || this.steps.length) return
    this.poses.set(
      this.root,
      pose(new Vector3(), part.owner.quaternion, homeSize / part.span)
    )
  }
  private fly(
    from: Poses,
    to: Poses,
    final: Poses,
    toFrame: Vector2,
    now: number,
    returning?: Step[]
  ) {
    this.flight = {
      start: now,
      from,
      to,
      final,
      fromFrame: this.frame.clone(),
      toFrame,
      returning,
    }
    this.poses.clear()
    for (const [node, object] of from) this.poses.set(node, object.clone(false))
    this.advance(now)
  }
  open(node: AssemblyModule, children: AssemblyModule[], now: number) {
    if (this.moving) return false
    const model = this.models.get(node),
      origin = this.poses.get(node)
    if (!model || !origin) return false
    const parts: [AssemblyModule, PartModel][] = []
    const ancestors = new Set(this.trail)
    for (const child of children) {
      const part = this.models.get(child)
      if (part && !ancestors.has(child) && child !== node)
        parts.push([child, part])
    }
    if (!parts.length && this.poses.size === 1 && this.trail.at(-1) === node)
      return false
    const before = copyPoses(this.poses)
    const { packed, spread, frame } = parts.length
      ? separate(model, origin, parts)
      : {
          frame: new Vector2(homeSize, homeSize),
          packed: new Map([[node, origin.clone(false)]]),
          spread: new Map([
            [
              node,
              pose(new Vector3(), origin.quaternion, homeSize / model.span),
            ],
          ]),
        }
    const from = copyPoses(before),
      to = copyPoses(spread)
    from.delete(node)
    for (const [child, object] of packed) from.set(child, object)
    for (const [sibling, object] of from) {
      if (to.has(sibling)) continue
      const hidden = object.clone(false)
      hidden.scale.setScalar(0)
      to.set(sibling, hidden)
    }
    this.steps.push({ node, before, packed, frame: this.frame.clone() })
    this.fly(from, to, spread, frame, now)
    return true
  }
  back(now: number, ancestor?: AssemblyModule) {
    this.advance(now)
    const returning = this.flight?.returning
    if (returning && !ancestor) return
    let depth = this.steps.length - 1
    if (ancestor === this.root) depth = 0
    else if (ancestor) {
      const index = this.steps.findIndex((step) => step.node === ancestor)
      if (index < 0) return
      depth = index + 1
    }
    if (depth < 0 || depth >= this.steps.length) return
    const steps = this.steps.splice(depth)
    if (returning) steps.push(...returning)
    const destination = steps[0]
    this.fly(
      copyPoses(this.poses),
      packedReturnPoses(steps),
      destination.before,
      destination.frame,
      now,
      steps
    )
    return true
  }
  advance(now: number) {
    const flight = this.flight
    if (!flight) return
    const t = MathUtils.clamp((now - flight.start) / flightDuration, 0, 1)
    const eased = t * t * (3 - 2 * t)
    this.frame.lerpVectors(flight.fromFrame, flight.toFrame, eased)
    for (const [node, object] of this.poses) {
      const from = flight.from.get(node),
        to = flight.to.get(node)
      if (from && to) mix(object, from, to, eased)
    }
    if (t < 1) return
    this.poses.clear()
    for (const [node, object] of flight.final)
      this.poses.set(node, object.clone(false))
    this.flight = undefined
  }
}
