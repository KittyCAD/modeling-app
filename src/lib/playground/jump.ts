// Metres and seconds. An ordinary hop peaks about 55 cm above the ground.
const gravity = 16
const takeoff = 4.2

export function playerJump() {
  // Zero is the top of the arc. Only undefined means grounded.
  let velocity: number | undefined
  return {
    get velocity() {
      return velocity
    },
    restore(speed?: number) {
      velocity = Number.isFinite(speed) ? speed : undefined
    },
    start(elevation = 0) {
      if (velocity !== undefined) return
      // The object inspection camera is already above normal eye height.
      velocity = Math.sqrt(Math.max(0, takeoff ** 2 - 2 * gravity * elevation))
    },
    step(y: number, standing: number, dt: number) {
      if (velocity === undefined) {
        return y + (standing - y) * Math.min(1, dt * 14)
      }
      const next = y + velocity * dt - 0.5 * gravity * dt ** 2
      velocity -= gravity * dt
      if (velocity <= 0 && next <= standing) {
        velocity = undefined
        return standing
      }
      return next
    },
  }
}
