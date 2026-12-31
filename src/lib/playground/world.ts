export type Wall = { minX: number; minZ: number; maxX: number; maxZ: number }

// Leave a level area for each build so vegetation stays clear of moving parts.
export const pads = [
  [-0.5, 7.7],
  [4.5, 6.9],
  [-5.5, 7.3],
  [-1.5, 2.6],
  [7.4, 3.25],
  [7.4, 11.75],
  [2, 12.4],
  [-6.35, 12.25],
] as const

export function shore(z: number) {
  return -11 + 0.75 * Math.sin(z * 0.42) + 0.4 * Math.cos(z * 0.85)
}

// Top faces of the pier, porch boards, rug and interior planks. The camera
// and the companion share these heights even when approaching from the side.
export function groundHeight({ x, z }: { x: number; z: number }) {
  if (x < -9.99 && Math.abs(z - 6) < 1.175) return 0.105
  const house = Math.abs(x + 5)
  if (z >= 0 && z < 1.54 && house < 1.59) return 0.081
  if (z >= 0 || z <= -6) return 0
  if (house < 1.42 && Math.abs(z + 3.39) < 1.02) return 0.116
  return house < 3.6 || (x > 2 && x < 9) ? 0.076 : 0
}

export function onLand(x: number, z: number) {
  const dock = x > -19.65 && z > 4.9 && z < 7.1
  return (dock || x > shore(z) + 0.4) && x < 21 && z > -10 && z < 23
}

export function canWalk(x: number, z: number, walls: Wall[], r = 0.25) {
  return (
    onLand(x, z) &&
    !walls.some(
      (wall) =>
        x + r > wall.minX &&
        x - r < wall.maxX &&
        z + r > wall.minZ &&
        z - r < wall.maxZ
    )
  )
}

export const start = { x: -4.15, z: 13.35, yaw: -0.145, pitch: -0.014 }

// Destinations have a clear line of sight to the building or lake.
export const places = {
  Clearing: start,
  House: { x: -5, z: 1.85, yaw: 0, pitch: -0.095 },
  Workshop: { x: 5.46, z: -3.64, yaw: -0.025, pitch: -0.088 },
  Dock: { x: -13, z: 6, yaw: 1.68, pitch: -0.085 },
}
export type Place = keyof typeof places

// Travel IDs double as messages to saved worlds. Keep them stable across renames.
export function placeLabel(place: Place) {
  return place === 'Workshop' ? 'KCL Workshop' : place
}

export function locationName(x: number, z: number) {
  if (x < -11) return 'Lakeside dock'
  if (z < 0 && z > -6) {
    if (x > -8.6 && x < -1.4) return 'Lake house'
    if (x > 2 && x < 9) return placeLabel('Workshop')
  }
  if (x > 12 || z < -7 || z > 16) return 'Pine forest'
  return 'Pinewater Lake'
}

export function seedRandom() {
  let seed = 547131
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
}
