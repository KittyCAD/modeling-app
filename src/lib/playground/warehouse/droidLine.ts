import {
  bays,
  docks,
  type Obstacle,
  packing,
  type Pose,
  walkable,
} from '@src/lib/playground/warehouse/site'

type Point = Pick<Pose, 'x' | 'y'>
const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y)
export const reach = 0.64

// Each transfer table buffers one tote. The next operator can collect it
// only after the rollers have moved it from the left end to the right.
function table(bay: Obstacle & { id: string }, transfer: boolean) {
  const north = bay.id.startsWith('m')
  const x = bay.x + bay.width / 2
  const y = north ? bay.y - 0.53 : bay.y + bay.depth + 0.53
  const stop = y + (north ? -reach : reach)
  const offset = transfer ? 0.9 : 0
  return {
    id: bay.id,
    x,
    y,
    transfer,
    offset,
    yaw: north ? Math.PI : 0,
    input: { x: x - offset, y: stop },
    output: { x: x + offset, y: stop },
    progress: 1,
  }
}

type Table = ReturnType<typeof table>
type Job = 'collect' | 'lift' | 'deliver' | 'lower'

function courier(from: Table, to: Table, lane: number) {
  const route = [
    from.output,
    { x: from.output.x, y: lane },
    { x: to.input.x, y: lane },
    to.input,
  ]
  return {
    from,
    to,
    route,
    ...from.output,
    yaw: from.yaw,
    speed: 0,
    stride: 0,
    next: 0,
    job: 'collect' as Job,
    loaded: false,
    handling: 0,
    waiting: false,
    deliveries: 0,
  }
}

export type Courier = ReturnType<typeof courier>

function turn(droid: Courier, yaw: number, dt: number) {
  const delta = yaw - droid.yaw
  const angle = Math.atan2(Math.sin(delta), Math.cos(delta))
  const step = Math.min(Math.abs(angle), 3.2 * dt)
  droid.yaw += Math.sign(angle) * step
  return step === Math.abs(angle)
}

function handle(droid: Courier, dt: number) {
  const lifting = droid.job === 'lift'
  const table = lifting ? droid.from : droid.to
  droid.handling = Math.min(1, droid.handling + dt / 1.65)
  if (droid.handling >= 0.5 && droid.loaded !== lifting) {
    droid.loaded = lifting
    table.progress = lifting && table.transfer ? -1 : 0
    if (!lifting) droid.deliveries++
  }
  if (droid.handling === 1) {
    droid.handling = 0
    droid.job = lifting ? 'deliver' : 'collect'
    droid.next = lifting ? 1 : droid.route.length - 2
  }
}

function advance(
  droid: Courier,
  dt: number,
  walls: Obstacle[],
  people: Point[]
) {
  if (droid.job === 'lift' || droid.job === 'lower') {
    handle(droid, dt)
    return
  }
  const target = droid.route[droid.next]
  const remaining = distance(droid, target)
  droid.waiting = false
  if (remaining < 0.0001) {
    droid.speed = 0
    if (droid.next > 0 && droid.next < droid.route.length - 1) {
      droid.next += droid.loaded ? 1 : -1
      return
    }
    const table = droid.loaded ? droid.to : droid.from
    if (!turn(droid, table.yaw, dt)) return
    if (droid.loaded ? table.progress < 0 : table.progress === 1)
      droid.job = droid.loaded ? 'lower' : 'lift'
    else droid.waiting = true
    return
  }
  const dx = (target.x - droid.x) / remaining
  const dy = (target.y - droid.y) / remaining
  if (!turn(droid, Math.atan2(dx, -dy), dt)) return
  if (
    droid.loaded &&
    droid.next === droid.route.length - 1 &&
    remaining < 0.75 &&
    droid.to.progress >= 0
  ) {
    droid.waiting = true
    droid.speed = 0
    return
  }
  const speed = Math.min(
    droid.loaded ? 1.32 : 1.62,
    droid.speed + 3 * dt,
    Math.sqrt(6 * remaining)
  )
  const step = Math.min(remaining, speed * dt)
  const x = droid.x + dx * step,
    y = droid.y + dy * step
  const blocked = people.some((person) => {
    const gap = Math.hypot(x - person.x, y - person.y)
    return gap < 1 && gap < distance(droid, person)
  })
  if (blocked || !walkable(x, y, walls)) {
    droid.waiting = true
    droid.speed = 0
    return
  }
  droid.speed = speed
  droid.x = x
  droid.y = y
  droid.stride += step
}

export function droidLine(walls: Obstacle[]) {
  const source = table(bays.find((b) => b.id === 'm01')!, false)
  const assembly = table(bays.find((b) => b.id === 'a01')!, true)
  const pack = table({ ...packing, id: 'p01' }, true)
  const dispatch = table(docks[docks.length - 1], false)
  const tables = [source, assembly, pack, dispatch]
  for (const { x, y, transfer } of tables)
    walls.push({ x, y, width: transfer ? 2.54 : 0.82, depth: 0.64 })

  // The three routes never cross. Each end of a shared table has its own
  // approach, outside the user's editable machine envelopes.
  const parts = courier(source, assembly, 21.8)
  const units = [
    parts,
    courier(assembly, pack, 17.65),
    courier(pack, dispatch, 17.65),
  ]
  Object.assign(parts, {
    x: source.x - 4,
    y: parts.route[1].y,
    yaw: -Math.PI / 2,
    loaded: true,
    job: 'deliver',
    next: 2,
  })
  dispatch.progress = -1
  pack.progress = 0
  return {
    tables,
    units,
    update(dt: number, player: Point, guide: Point) {
      const people = [player, guide]
      for (const station of tables) {
        if (station.progress < 0) continue
        station.progress = Math.min(
          1,
          station.progress + dt / (station.transfer ? 3.6 : 2.8)
        )
        if (station === dispatch && station.progress === 1)
          station.progress = -1
      }
      for (const droid of units) advance(droid, dt, walls, people)
    },
    clear: (x: number, y: number, pose: Point) =>
      units.every(
        (unit) =>
          distance(unit, { x, y }) >= Math.min(0.78, distance(unit, pose))
      ),
    // Stand off the line of travel, looking into a lift or an approaching load.
    lookout: (): Pose => {
      const active =
        units.find((u) => u.job === 'lift' || u.job === 'lower') ??
        units.find((u) => u.loaded && !u.waiting) ??
        units.find((u) => !u.waiting) ??
        parts
      const y = active.y > 20 ? Math.max(19.35, active.y - 2.8) : 19.85
      const side = Math.sin(active.yaw) < -0.5 ? -1 : 1
      const separation = Math.max(
        1.4,
        Math.sqrt(Math.max(0, 10 - (y - active.y) ** 2))
      )
      const x = active.x + side * separation
      return { x, y, yaw: Math.atan2(x - active.x, active.y - y), pitch: -0.23 }
    },
    view: () =>
      units.map(
        ({ x, y, from, to, job, waiting, loaded, deliveries }, index) => ({
          id: index + 1,
          x,
          y,
          from: from.id,
          to: to.id,
          job,
          waiting,
          loaded,
          deliveries,
        })
      ),
  }
}
