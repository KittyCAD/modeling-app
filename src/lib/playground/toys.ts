import * as T from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

export type ToyKind = 'ramp' | 'target' | 'hoop' | 'pins' | 'spring'
export const toyNames: Record<ToyKind, string> = {
  ramp: 'Jump ramp',
  target: 'Bullseye',
  hoop: 'Basketball hoop',
  pins: 'Bowling lane',
  spring: 'Spring pad',
}

type XYZ = [number, number, number]
type Trial = (power: number) => {
  step: (seconds: number) => void
  result: () => string
}

const cream = '#fff2cf'
const navy = '#21394a'
const teal = '#188788'
const wood = '#b76a37'
const honey = '#f2b463'
const orange = '#ff6236'
const tau = Math.PI * 2
const gravity = 9.81
const step = 1 / 120

// Bake the painted parts of each independently moving piece into one draw call.
class Kit {
  readonly group = new T.Group()
  private readonly paint = new T.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.72,
    flatShading: true,
  })
  private parts: T.BufferGeometry[] = []
  readonly accent: string
  constructor(accent: string) {
    this.accent = accent
  }

  part(
    shape: T.BufferGeometry,
    color: string,
    pos: XYZ,
    rotation: XYZ = [0, 0, 0]
  ) {
    const geometry = shape.index ? shape.toNonIndexed() : shape
    geometry.applyQuaternion(
      new T.Quaternion().setFromEuler(new T.Euler(...rotation))
    )
    geometry.translate(...pos)
    const rgb = new T.Color(color)
    const colors = new Float32Array(geometry.getAttribute('position').count * 3)
    for (let i = 0; i < colors.length; i += 3) {
      rgb.toArray(colors, i)
    }
    geometry.setAttribute('color', new T.BufferAttribute(colors, 3))
    this.parts.push(geometry)
  }

  box(color: string, size: XYZ, pos: XYZ, rotation?: XYZ) {
    this.part(new T.BoxGeometry(...size), color, pos, rotation)
  }

  disk(color: string, r: number, h: number, pos: XYZ, rotation?: XYZ) {
    this.part(new T.CylinderGeometry(r, r, h, 24), color, pos, rotation)
  }

  ring(color: string, r: number, width: number, pos: XYZ, rotation?: XYZ) {
    this.part(new T.TorusGeometry(r, width, 6, 32), color, pos, rotation)
  }

  mesh(name: string) {
    const mesh = new T.Mesh(mergeGeometries(this.parts), this.paint)
    mesh.name = name
    mesh.castShadow = true
    mesh.receiveShadow = true
    this.group.add(mesh)
    this.parts = []
    return mesh
  }

  ball(radius: number, color: string, trim: string) {
    this.part(new T.SphereGeometry(radius, 20, 14), color, [0, 0, 0])
    for (let i = 0; i < 3; i++) {
      this.ring(
        trim,
        radius,
        radius * 0.026,
        [0, 0, 0],
        [0, (Math.PI * i) / 3, 0]
      )
    }
    this.ring(trim, radius, radius * 0.026, [0, 0, 0], [Math.PI / 2, 0, 0])
    return this.mesh('Ball')
  }

  dispose() {
    const geometries = new Set<T.BufferGeometry>()
    for (const mesh of this.group.children) {
      if (mesh instanceof T.Mesh) geometries.add(mesh.geometry)
    }
    this.group.removeFromParent()
    this.group.clear()
    this.paint.dispose()
    for (const geometry of geometries) geometry.dispose()
  }
}

function ramp(kit: Kit): Trial {
  const slope = Math.atan(0.5)
  const length = Math.hypot(0.62, 1.24)
  kit.box(wood, [1.48, 0.09, length], [0, 0.275, 0.72], [slope, 0, 0])
  for (const x of [-0.7, 0.7]) {
    kit.box(kit.accent, [0.12, 0.16, length], [x, 0.33, 0.72], [slope, 0, 0])
    kit.box(navy, [0.12, 0.56, 0.12], [x, 0.28, 0.16])
    kit.box(navy, [0.12, 0.27, 0.12], [x, 0.135, 0.76])
    kit.box(
      cream,
      [0.06, 0.015, length],
      [x * 0.83, 0.325, 0.72],
      [slope, 0, 0]
    )
  }
  for (let i = 0; i < 3; i++) {
    for (const side of [-1, 1]) {
      kit.box(
        honey,
        [0.47, 0.018, 0.11],
        [side * 0.19, 0.525 - i * 0.12, 0.33 + i * 0.24],
        [slope, -side * 0.48, 0]
      )
    }
  }
  kit.disk(teal, 0.62, 0.022, [0, 0.012, -1.22])
  kit.ring(cream, 0.49, 0.025, [0, 0.024, -1.22], [Math.PI / 2, 0, 0])
  kit.disk(honey, 0.16, 0.025, [0, 0.025, -1.22])
  kit.mesh('Ramp and landing mark')

  kit.box(kit.accent, [0.46, 0.14, 0.76], [0, 0.16, 0])
  kit.box(navy, [0.38, 0.16, 0.34], [0, 0.29, 0.03])
  kit.box(cream, [0.43, 0.04, 0.39], [0, 0.38, 0.03])
  kit.box(cream, [0.09, 0.01, 0.76], [0, 0.234, 0])
  for (const side of [-1, 1]) {
    for (const z of [-0.24, 0.24]) {
      kit.disk(
        '#1c2331',
        0.125,
        0.12,
        [side * 0.24, 0.125, z],
        [0, 0, Math.PI / 2]
      )
      kit.disk(
        honey,
        0.065,
        0.125,
        [side * 0.24, 0.125, z],
        [0, 0, Math.PI / 2]
      )
    }
    kit.box('#f35137', [0.1, 0.06, 0.025], [side * 0.14, 0.17, 0.39])
  }
  const car = kit.mesh('Racer')
  return (power) => {
    const speed = power * 3.1
    const launchZ = 0.1
    let distance = 0
    let vy = speed * Math.sin(slope)
    const forward = speed * Math.cos(slope)
    car.position.set(0, 0.17, 1)
    car.rotation.x = slope
    return {
      step(dt) {
        if (distance > 0) return
        car.position.z -= forward * dt
        if (car.position.z < launchZ) {
          vy -= gravity * dt
          car.rotation.x = Math.atan2(vy, forward) * 0.55
        }
        car.position.y += vy * dt
        if (car.position.y <= 0.035) {
          car.position.y = 0.035
          car.rotation.x = 0
          distance = launchZ - car.position.z
        }
      },
      result: () =>
        `The car jumped ${distance.toFixed(2)} m and landed ${Math.abs(car.position.z + 1.22) <= 0.49 ? 'on' : 'off'} the mark.`,
    }
  }
}

function shooting(kit: Kit, hoop: boolean): Trial {
  const y = hoop ? 1.82 : 1.25
  const z = hoop ? -0.74 : -1.06
  const r = hoop ? 0.155 : 0.11
  kit.box(navy, [1.22, 0.16, 0.86], [0, 0.08, -1.28])
  kit.box(kit.accent, [1.24, 0.06, 0.88], [0, 0.18, -1.28])
  kit.box(wood, [0.2, y, 0.21], [0, y / 2, -1.37])
  kit.box(teal, [0.23, 0.42, 0.24], [0, 0.42, -1.37])
  kit.disk(teal, 0.25, 0.1, [-0.4, 0.05, 1.32])
  kit.disk(navy, 0.09, 0.28, [-0.4, 0.2, 1.32])
  kit.disk(kit.accent, 0.21, 0.08, [-0.4, 0.36, 1.32])
  if (hoop) {
    kit.box(kit.accent, [1.68, 1.06, 0.12], [0, y + 0.29, -1.2])
    kit.box(cream, [1.56, 0.94, 0.035], [0, y + 0.29, -1.124])
    kit.box(teal, [0.7, 0.5, 0.025], [0, y + 0.2, -1.09])
    kit.box(cream, [0.61, 0.41, 0.025], [0, y + 0.2, -1.073])
    kit.ring(kit.accent, 0.37, 0.034, [0, y, z], [Math.PI / 2, 0, 0])
    for (let i = 0; i < 12; i++) {
      const a = (tau * i) / 12
      kit.box(
        cream,
        [0.015, 0.4, 0.015],
        [0.32 * Math.sin(a), y - 0.19, z + 0.32 * Math.cos(a)],
        [0.25, a, 0]
      )
    }
    kit.ring(cream, 0.27, 0.012, [0, y - 0.38, z], [Math.PI / 2, 0, 0])
    kit.ring(cream, 0.32, 0.012, [0, y - 0.19, z], [Math.PI / 2, 0, 0])
  } else {
    for (const [i, color] of [
      wood,
      navy,
      cream,
      teal,
      cream,
      kit.accent,
      honey,
    ].entries()) {
      kit.disk(
        color,
        0.77 - i * 0.11,
        i === 0 ? 0.19 : 0.012,
        [0, y, i === 0 ? z - 0.15 : z - 0.061 + i * 0.01],
        [Math.PI / 2, 0, 0]
      )
    }
  }
  kit.mesh(hoop ? 'Net and backboard' : 'Target stand')
  const ball = kit.ball(r, hoop ? orange : honey, hoop ? navy : kit.accent)
  return (power) => {
    const p = ball.position.set(-0.4, 0.4 + r, 1.32)
    ball.rotation.set(0, 0, 0)
    const flight = hoop ? 0.95 : 0.66
    const v = new T.Vector3(
      -p.x / flight,
      (y - p.y) / flight + (gravity * flight) / 2,
      (z - p.z) / flight
    ).multiplyScalar(power)
    let offset = Infinity
    return {
      step(dt) {
        const previousY = p.y
        p.addScaledVector(v, dt)
        p.y -= (gravity * dt * dt) / 2
        v.y -= gravity * dt
        ball.rotation.x += (v.z * dt) / r
        if (hoop) {
          if (previousY >= y && p.y < y && !Number.isFinite(offset)) {
            offset = Math.hypot(p.x, p.z - z)
            if (offset <= 0.37 - r) {
              v.x *= 0.1
              v.z *= 0.1
            } else if (offset < 0.37 + r) {
              v.y *= -0.28
              v.z = 0.9
            }
          }
          if (v.z < 0 && p.z <= -1.07 + r && Math.abs(p.y - y - 0.29) < 0.52)
            v.z *= -0.47
        } else if (p.z <= z + r && !Number.isFinite(offset)) {
          offset = Math.hypot(p.x, p.y - y)
          if (offset <= 0.77) v.z *= -0.42
        }
        if (p.y <= r && v.y < 0) {
          p.y = r
          v.y *= -0.48
          v.z *= 0.55
          v.x *= 0.55
        }
        if (p.z < -1.65) {
          p.z = -1.65
          v.z = Math.abs(v.z) * 0.4
        }
      },
      result() {
        if (!Number.isFinite(offset))
          return 'The throw came up short. Try more power.'
        const score = hoop
          ? offset <= 0.37 - r
            ? 'Basket!'
            : 'Missed the hoop.'
          : offset <= 0.11
            ? 'Bullseye!'
            : offset <= 0.77
              ? 'Hit!'
              : 'Missed the board.'
        return `${score} ${Math.round(offset * 100)} cm from center.`
      },
    }
  }
}

function spring(kit: Kit): Trial {
  kit.disk(navy, 0.88, 0.15, [0, 0.075, 0])
  kit.disk(kit.accent, 0.84, 0.08, [0, 0.19, 0])
  for (let i = 0; i < 10; i++) {
    const a = (tau * i) / 10
    kit.disk(cream, 0.041, 0.03, [0.75 * Math.sin(a), 0.23, 0.75 * Math.cos(a)])
  }
  kit.box(wood, [0.12, 3.4, 0.12], [-0.92, 1.7, -0.44])
  for (let i = 1; i < 14; i++) {
    kit.box(
      i % 4 === 0 ? kit.accent : cream,
      [i % 4 === 0 ? 0.3 : 0.15, 0.05, 0.15],
      [-0.88, i / 4, -0.44]
    )
  }
  kit.mesh('Base and height gauge')
  const path = new T.CatmullRomCurve3(
    Array.from(
      { length: 81 },
      (_, i) =>
        new T.Vector3(
          0.34 * Math.cos((tau * i) / 16),
          i / 80,
          0.34 * Math.sin((tau * i) / 16)
        )
    )
  )
  kit.part(new T.TubeGeometry(path, 100, 0.067, 8), teal, [0, 0, 0])
  const coil = kit.mesh('Coil')
  coil.position.y = 0.23
  kit.disk(kit.accent, 0.72, 0.14, [0, -0.07, 0])
  kit.ring(cream, 0.58, 0.035, [0, 0, 0], [Math.PI / 2, 0, 0])
  kit.disk(navy, 0.42, 0.02, [0, 0, 0])
  const plate = kit.mesh('Launch plate')
  const ball = kit.ball(0.21, honey, orange)
  return (power) => {
    const compression = 0.32 * power
    const rest = 0.86
    plate.position.y = rest
    coil.scale.y = rest - 0.36
    ball.position.set(0, rest + 0.22, 0)
    ball.rotation.set(0, 0, 0)
    let time = 0
    let apex = 0
    // Equate stored spring energy with the kinetic energy of the launched ball.
    let vy = Math.sqrt(360) * compression
    return {
      step(dt) {
        time += dt
        if (time < 0.4) {
          plate.position.y =
            rest - compression * Math.min(time / 0.32, (0.4 - time) / 0.08)
          coil.scale.y = plate.position.y - 0.36
          ball.position.y = plate.position.y + 0.22
          return
        }
        plate.position.y = rest
        coil.scale.y = rest - 0.36
        ball.position.y += vy * dt - (gravity * dt * dt) / 2
        vy -= gravity * dt
        ball.rotation.x += vy * dt
        apex = Math.max(apex, ball.position.y - rest - 0.22)
        if (ball.position.y <= rest + 0.22) {
          ball.position.y = rest + 0.22
          vy *= -0.2
        }
      },
      result: () => `The ball rose ${apex.toFixed(2)} m above the pad.`,
    }
  }
}

function bowling(kit: Kit): Trial {
  for (let i = -4; i <= 4; i++) {
    kit.box(
      i % 2 === 0 ? honey : '#df944b',
      [0.194, 0.08, 3.54],
      [0.195 * i, 0.04, 0]
    )
  }
  for (const side of [-1, 1]) {
    kit.box(kit.accent, [0.13, 0.18, 3.6], [side * 0.94, 0.09, 0])
    kit.box(navy, [0.13, 0.19, 0.42], [side * 0.94, 0.095, 1.54])
  }
  for (let i = -2; i <= 2; i++) {
    kit.box(
      navy,
      [0.07, 0.01, 0.07],
      [i * 0.23, 0.08, 0.57 + 0.06 * Math.abs(i)],
      [0, Math.PI / 4, 0]
    )
  }
  kit.box(teal, [2, 0.38, 0.09], [0, 0.19, -1.74])
  kit.mesh('Lane')
  const profile = [
    [0.086, 0],
    [0.124, 0.14],
    [0.11, 0.22],
    [0.05, 0.36],
    [0.048, 0.44],
    [0.074, 0.51],
    [0.056, 0.57],
    [0, 0.59],
  ]
  kit.part(
    new T.LatheGeometry(
      profile.map(([x, y]) => new T.Vector2(x, y)),
      16
    ),
    cream,
    [0, 0, 0]
  )
  for (const y of [0.37, 0.42]) kit.disk(kit.accent, 0.053, 0.024, [0, y, 0])
  const pin = kit.mesh('Pin')
  const pins = Array.from({ length: 10 }, (_, i) =>
    i === 0 ? pin : pin.clone()
  )
  kit.group.add(...pins.slice(1))
  const ball = kit.ball(0.19, teal, cream)
  return (power) => {
    let index = 0
    for (let row = 0; row < 4; row++) {
      for (let col = 0; col <= row; col++) {
        const piece = pins[index++]
        piece.position.set((col - row / 2) * 0.35, 0.08, -0.35 - row * 0.33)
        piece.rotation.set(0, 0, 0)
      }
    }
    const p = ball.position.set(0.045, 0.27, 1.43)
    ball.rotation.set(0, 0, 0)
    let speed = power * 2.9
    const moving = new Map<T.Mesh, T.Vector3>()
    function hit(source: T.Vector3, radius: number, impulse: number) {
      for (const piece of pins) {
        if (moving.has(piece)) continue
        const dx = piece.position.x - source.x
        const dz = piece.position.z - source.z
        const distance = Math.hypot(dx, dz)
        if (distance < radius + 0.125 && distance > 0 && impulse > 0.35) {
          moving.set(
            piece,
            new T.Vector3(dx, 0, dz).multiplyScalar((impulse * 0.86) / distance)
          )
        }
      }
    }
    return {
      step(dt) {
        speed = Math.max(0, speed - dt * 0.5)
        p.z -= speed * dt
        ball.rotation.x -= (speed * dt) / 0.19
        hit(p, 0.19, speed)
        if (p.z <= -1.48) speed = 0
        for (const [piece, v] of moving) {
          const pos = piece.position.addScaledVector(v, dt)
          pos.z = Math.max(pos.z, -1.49)
          pos.x = T.MathUtils.clamp(pos.x, -0.77, 0.77)
          v.multiplyScalar(Math.exp(-3.2 * dt))
          hit(pos, 0.125, v.length())
          const tilt = Math.min(Math.PI / 2, piece.rotation.x + dt * 6)
          piece.rotation.set(tilt, Math.atan2(v.x, v.z), 0, 'YXZ')
          pos.y = 0.08 + 0.12 * Math.sin(tilt)
        }
      },
      result: () =>
        `${moving.size === pins.length ? 'Strike! ' : ''}${moving.size} of ${pins.length} pins down at ${(power * 2.9).toFixed(1)} m/s.`,
    }
  }
}

const build = {
  ramp,
  target: (kit: Kit) => shooting(kit, false),
  hoop: (kit: Kit) => shooting(kit, true),
  pins: bowling,
  spring,
}

export function makeToy(kind: ToyKind, color = orange) {
  const kit = new Kit(color)
  kit.group.name = toyNames[kind]
  const start = build[kind](kit)
  let trial = start(1)
  let done: ((result: string) => void) | undefined
  let elapsed = 0
  let frames = 0
  let disposed = false

  return {
    group: kit.group,
    test(callback: (result: string) => void, power = 1) {
      if (disposed) return
      done = callback
      elapsed = frames = 0
      trial = start(
        Number.isFinite(power) ? T.MathUtils.clamp(power, 0.65, 1.25) : 1
      )
    },
    tick(dtSeconds: number) {
      if (!done || !Number.isFinite(dtSeconds) || dtSeconds <= 0) return
      // Slow the action for spectators. A fixed timestep keeps contacts and
      // measured results consistent across frame rates.
      elapsed += dtSeconds * 0.65
      while (frames < 300 && (frames + 1) * step <= elapsed) {
        trial.step(step)
        frames++
      }
      if (frames === 300) {
        const report = done
        done = undefined
        report(trial.result())
      }
    },
    dispose() {
      if (disposed) return
      disposed = true
      done = undefined
      kit.dispose()
    },
  }
}
