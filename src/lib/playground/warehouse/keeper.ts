import { createKeeper as createHubKeeper } from '@src/lib/playground/standalone/hubKeeper'
import type { Scene } from 'three'

export function createKeeper(scene: Scene) {
  return createHubKeeper(scene, 'workwear')
}
