import * as T from 'three'
import settings from './hearth.json'

export function mount({ root }: { root: T.Group }) {
  const { color, intensity, range, flicker } = settings
  if (
    !/^#[0-9a-f]{6}$/i.test(color) ||
    ![intensity, range, flicker].every(Number.isFinite) ||
    intensity < 0 ||
    range <= 0 ||
    flicker < 0
  ) {
    throw new Error(
      'Check the hearth light color, intensity, range and flicker.'
    )
  }
  const fire = new T.PointLight(color, intensity, range)
  fire.position.set(-5, 0.95, -4.48)
  root.add(fire)
  root.name = 'Lake house firelight'
  return {
    tick(_dt: number, time: number) {
      fire.intensity = Math.max(
        0,
        intensity *
          (1 +
            flicker * (0.096 * Math.sin(17 * time) + 0.13 * Math.sin(8 * time)))
      )
    },
  }
}
