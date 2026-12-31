import layout from '@src/lib/playground/warehouse/layout.json'
import settings from '@src/lib/playground/warehouse/portals.json'
import * as T from 'three'

export const bays = layout.bays
export const desk = layout.desk
export const walk = layout.walk
export const width = layout.width
export const depth = layout.depth
export const packing = layout.packing
export const office = layout.office
const fixed = layout.portals ?? []
// One extra opening per 12 m span between the office and the original gates.
// Keep the posts north of the machine pads and south of the Y=44 walkway.
export const portalCapacity = fixed.length ? fixed.length + width / 12 - 2 : 0
const slots = [...fixed]
for (let i = fixed.length; i < portalCapacity; i++) {
  slots.push({
    id: 't' + String(i + 1).padStart(2, '0'),
    label: 'Portal ' + (i + 1),
    x: fixed[0].x - 12 * (i - fixed.length + 1),
    y: fixed[0].y + fixed[0].depth,
    width: 8,
    depth: 3.1,
  })
}
const entries: Record<string, { label?: unknown; destination?: unknown }> =
  settings
export const portals = slots.flatMap((pad, index) => {
  const extra = index >= fixed.length
  const entry = entries?.[pad.id]
  if (extra && (!entry || typeof entry !== 'object')) return []
  const name = typeof entry?.label === 'string' ? entry.label.trim() : ''
  const label = name.slice(0, 28) || pad.label
  const slug = entry?.destination
  const destination =
    typeof slug === 'string' &&
    /^[a-z][a-z0-9-]{0,47}$/.test(slug) &&
    !/^(?:[amd]\d\d|main|con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(slug)
      ? slug
      : undefined
  return [
    {
      ...pad,
      extra,
      label,
      defaultLabel: label,
      destination,
      linked: false,
      gateX: pad.x + pad.width - 2,
      centerY: pad.y + pad.depth / 2,
    },
  ]
})
export type Portal = (typeof portals)[number]
export const poster = portals.length
  ? {
      x: portals[0].gateX,
      y: portals[0].y + portals[0].depth + 1.5,
      width: 0.4,
      depth: 2.7,
    }
  : undefined
export const portalPost = { offset: 1.38, width: 0.44, depth: 0.34 }
// Test just the accepted X movement, before sliding along Y. Visits and
// restored poses never trigger a gate, even if they land in its doorway.
export function crossesPortal(
  pad: Portal,
  fromX: number,
  toX: number,
  y: number
) {
  return (
    !!(pad.linked || pad.destination) &&
    fromX < pad.gateX !== toX < pad.gateX &&
    Math.abs(y - pad.centerY) < portalPost.offset - portalPost.depth / 2
  )
}

export function portalAt(x: number, y: number, approach = 0) {
  return portals.find(
    (p) =>
      x >= p.x - approach && x < p.x + p.width && y >= p.y && y < p.y + p.depth
  )
}

export const apronX = layout.apronX
export const docks = bays.filter((bay) => bay.id.startsWith('d'))
export type Bay = (typeof bays)[number]
export const department = (bay: Bay) =>
  bay.id.startsWith('m')
    ? 'Manufacturing'
    : bay.id.startsWith('a')
      ? 'Assembly'
      : docks.length === 1
        ? 'Shipping & receiving'
        : bay.id === 'd01'
          ? 'Receiving'
          : 'Shipping'

export type Pose = { x: number; y: number; yaw: number; pitch: number }
export const start: Pose = { x: 8.75, y: 18.8, yaw: -1.35, pitch: -0.1 }
export function landing(id: string): Pose | undefined {
  if (id === 'hall') return { ...start }
  if (id === 'main')
    return { x: desk[0], y: desk[1] + 1.9, yaw: Math.PI, pitch: -0.24 }
  if (id === 'arrival') return { x: -22, y: 44, yaw: -1.68, pitch: 0.09 }
  if (id === 'pack')
    return {
      x: packing.x + packing.width / 2,
      y: packing.y + packing.depth - 1.65,
      yaw: Math.PI,
      pitch: -0.26,
    }
  if (id === 'yard') return { x: apronX - 9, y: -31, yaw: -0.59, pitch: 0.115 }
  if (id === 'shipping') return landing(docks[docks.length - 1].id)
  if (id === 'portals' && poster && portals[1]) {
    return {
      x: portals[1].x - 1.65,
      y: portals[1].centerY + 1.4,
      yaw: -Math.PI / 2,
      pitch: 0,
    }
  }
  const portal = portals.find((p) => p.id === id)
  if (portal)
    return {
      x: portal.x,
      y: portal.centerY,
      yaw: -Math.PI / 2,
      pitch: -0.04,
    }
  const bay = bays.find((item) => item.id === id)
  if (bay) {
    const north = bay.id.startsWith('m')
    return {
      x: bay.x + bay.width / 2,
      y: north ? bay.y + 1 : bay.y + bay.depth - 1,
      yaw: north ? 0 : Math.PI,
      pitch: Object.hasOwn(placements, id) ? -0.24 : -0.08,
    }
  }
}

export function stationAt(x: number, y: number) {
  if (Math.hypot(x - desk[0], y - desk[1]) < 3.2) return 'main'
  return bays.find(
    (b) => x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.depth
  )?.id
}

export type Obstacle = { x: number; y: number; width: number; depth: number }
export function walkable(x: number, y: number, walls: Obstacle[]) {
  return (
    x >= -35 &&
    x <= width + 35 &&
    y >= -59 &&
    y <= depth + 29 &&
    // Approach the recessed apron from the ramp at the south end.
    !(
      y < -0.15 &&
      y > -51 &&
      (Math.abs(x - apronX) < 0.3 || Math.abs(x - width) < 0.3)
    ) &&
    !walls.some(
      (wall) =>
        Math.abs(x - wall.x) < wall.width * 0.5 + 0.28 &&
        Math.abs(y - wall.y) < wall.depth * 0.5 + 0.28
    )
  )
}

export const grade = (x: number, y: number) =>
  x >= apronX && x <= width && y < -0.45
    ? -1.2 * T.MathUtils.clamp((y + 51) / 15, 0, 1)
    : 0

export const guideFloor = {
  walkable,
  grade,
  offsetAngle: (x: number, y: number) =>
    portalAt(x, y, 2) ? Math.PI / 2 : 0.45,
}

type Family = { id: string; material: string; elements: number[][] }
export function stationModel(bay: Bay, families: Family[]) {
  return families.map(({ id, material, elements }) => ({
    id: bay.id + '-' + id,
    material,
    elements: elements.map(([dx, dy, ...part]) => [
      dx + bay.x + bay.width / 2,
      dy + bay.y + bay.depth / 2,
      ...part,
    ]),
  }))
}

const placements: Record<string, Family[]> = layout.placements
export const equipment = bays.flatMap((b) =>
  stationModel(b, placements[b.id] ?? [])
)
const basis = new T.Quaternion().setFromAxisAngle(
  new T.Vector3(1, 0, 0),
  -Math.PI / 2
)

export function buildingModel(
  families: Family[],
  materials: Record<string, T.Material>
) {
  const foundations = new T.Group()
  const building = new T.Group()
  const overhead = new T.Group()
  const walls: Obstacle[] = []
  const members = new Map<T.Object3D, Family>()
  const geometry = new T.BoxGeometry()
  geometry.computeBoundingBox()
  const bounds = new T.Box3()
  const matrix = new T.Matrix4()
  const position = new T.Vector3()
  const rotation = new T.Quaternion()
  const scale = new T.Vector3()
  const radians = Math.PI / 180
  for (const family of families) {
    const { id, material, elements } = family
    const finish = Object.hasOwn(materials, material)
      ? materials[material]
      : materials.steel
    const mesh = new T.InstancedMesh(geometry, finish, elements.length)
    mesh.name = id
    members.set(mesh, family)
    mesh.castShadow = mesh.receiveShadow =
      material !== 'glass' && material !== 'officeGlass'
    elements.forEach(([x, y, z, width, depth, height, rx, ry, rz], index) => {
      position.set(x, z, -y)
      rotation
        .setFromEuler(new T.Euler(rx * radians, ry * radians, rz * radians))
        .premultiply(basis)
      scale.set(width, depth, height)
      mesh.setMatrixAt(index, matrix.compose(position, rotation, scale))
      bounds.copy(geometry.boundingBox!).applyMatrix4(matrix)
      if (bounds.min.y < 1.95 && bounds.max.y > 0.05) {
        walls.push({
          x,
          y,
          width: bounds.max.x - bounds.min.x,
          depth: bounds.max.z - bounds.min.z,
        })
      }
    })
    if (/^(footing|pedestal|gradeBeam|basePlate|anchor)/.test(id))
      foundations.add(mesh)
    else if (
      id === 'officeRoof' ||
      id === 'overheadDoor' ||
      id === 'overheadTrack' ||
      elements.every((e) => e[2] - e[5] / 2 > 6)
    )
      overhead.add(mesh)
    else building.add(mesh)
  }
  for (let x = 12; x < width; x += 12)
    walls.push({ x, y: depth / 2, width: 1.1, depth: 1.1 })
  for (const side of [-1, 1]) {
    for (const x of [-0.75, 0.75])
      walls.push({ x, y: 20 + side * 2.82, width: 0.2, depth: 0.2 })
    for (const bay of docks)
      walls.push({
        x: bay.x + bay.width / 2 + side * 2,
        y: 0.65,
        width: 0.2,
        depth: 0.2,
      })
  }
  walls.push({ x: desk[0], y: desk[1], width: 2.4, depth: 0.96 })
  if (poster) walls.push(poster)
  for (const pad of portals) {
    for (const side of [-1, 1]) {
      walls.push({
        x: pad.gateX,
        y: pad.centerY + side * portalPost.offset,
        width: portalPost.width,
        depth: portalPost.depth,
      })
    }
  }
  return { foundations, building, overhead, members, walls }
}
