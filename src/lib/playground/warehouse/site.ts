import layout from '@src/lib/playground/warehouse/layout.json'
import * as T from 'three'

export const bays = layout.bays
export const desk = layout.desk
export const walk = layout.walk
export type Bay = (typeof bays)[number]
export const department = (bay: Bay) =>
  bay.id.startsWith('m')
    ? 'Machining'
    : bay.id.startsWith('a')
      ? 'Assembly'
      : 'Staging'

export type Pose = { x: number; y: number; yaw: number; pitch: number }
export const start: Pose = { x: 5.5, y: 19.4, yaw: -1.38, pitch: 0.045 }
export function landing(id: string): Pose | undefined {
  if (id === 'hall') return { ...start }
  if (id === 'main')
    return { x: desk[0], y: desk[1] + 2.2, yaw: Math.PI, pitch: -0.24 }
  if (id === 'yard') return { x: 48, y: -31, yaw: -0.63, pitch: 0.125 }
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
    x <= 131 &&
    y >= -59 &&
    y <= 89 &&
    // Approach the recessed apron from the ramp at the south end.
    !(x > 59.7 && x < 96.3 && y < -0.15 && y > -51 && (x < 60.3 || x > 95.7)) &&
    !walls.some(
      (wall) =>
        Math.abs(x - wall.x) < wall.width * 0.5 + 0.28 &&
        Math.abs(y - wall.y) < wall.depth * 0.5 + 0.28
    )
  )
}

export const grade = (x: number, y: number) =>
  x >= 60 && x <= 96 && y < -0.45
    ? -1.2 * T.MathUtils.clamp((y + 51) / 15, 0, 1)
    : 0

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
    mesh.castShadow = mesh.receiveShadow = material !== 'glass'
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
    else if (elements.every((e) => e[2] - e[5] / 2 > 6)) overhead.add(mesh)
    else building.add(mesh)
  }
  for (let x = 12; x < 96; x += 12)
    walls.push({ x, y: 30, width: 1.1, depth: 1.1 })
  for (const side of [-1, 1]) {
    for (const x of [-0.75, 0.75])
      walls.push({ x, y: 21 + side * 2.82, width: 0.2, depth: 0.2 })
    for (const x of [66, 78, 90])
      walls.push({ x: x + side * 2, y: 0.65, width: 0.2, depth: 0.2 })
  }
  walls.push({ x: desk[0], y: desk[1], width: 2.4, depth: 0.96 })
  return { foundations, building, overhead, members, walls }
}
