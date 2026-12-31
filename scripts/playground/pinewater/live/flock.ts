import * as T from 'three'
import settings from './flock.json'

export function mount({ root }: { root: T.Group }) {
  const { count, color, wingspan, altitude, orbitSpeed } = settings
  if (
    !Number.isInteger(count) ||
    count < 0 ||
    count > 512 ||
    ![wingspan, altitude, orbitSpeed].every(Number.isFinite) ||
    wingspan <= 0 ||
    altitude < 1 ||
    !/^#[0-9a-f]{6}$/i.test(color)
  ) {
    throw new Error(
      'Check the bird count, color, wingspan, altitude and orbit speed.'
    )
  }
  root.name = 'Birds over the lake'
  if (!count) return
  const birds = new T.BufferGeometry()
  const coords = new T.BufferAttribute(new Float32Array(count * 12), 3)
  birds.setAttribute('position', coords)
  const flock = new T.LineSegments(birds, new T.LineBasicMaterial({ color }))
  flock.frustumCulled = false
  root.add(flock)
  let seed = 547131
  const random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
  const group = Array.from({ length: count }, (_, i) => [
    1.8 * i,
    0.5 * random(),
    Math.abs(i - Math.floor(count / 2)) * 1.2 + random(),
  ])
  const half = wingspan / 2
  return {
    tick(_dt: number, time: number) {
      const angle = orbitSpeed * time
      flock.position.set(
        -27 + 13 * Math.sin(angle),
        altitude + Math.sin(time * 0.25),
        -29 + 12 * Math.cos(angle)
      )
      flock.rotation.y = -angle
      group.forEach(([x, y, z], i) => {
        const flap = half * (9 / 17) * Math.sin(time * 4 + i * 1.8)
        coords.setXYZ(4 * i, x, y + flap, z - half)
        coords.setXYZ(4 * i + 1, x + 0.12, y, z)
        coords.setXYZ(4 * i + 2, x + 0.12, y, z)
        coords.setXYZ(4 * i + 3, x, y + flap, z + half)
      })
      coords.needsUpdate = true
    },
  }
}
