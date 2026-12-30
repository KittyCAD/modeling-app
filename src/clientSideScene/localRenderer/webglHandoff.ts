import type { WebGPURenderer } from 'three/webgpu'
import type { EnvMapLoader } from '@src/clientSideScene/localRenderer/EnvMapLoader'
import { reportRejection } from '@src/lib/trap'

/** The filtered lighting texture belongs to its WebGL context. Only this pair
 * can move between viewports. Scenes, input handlers and models stay local. */
type WebGLSurface = {
  renderer: WebGPURenderer
  envMapLoader: EnvMapLoader
}

const idle = new WeakMap<AbortSignal, () => WebGLSurface>()
const idleMs = 15_000

export function takeSurface(lifetime: AbortSignal) {
  return idle.get(lifetime)?.()
}

export function offerSurface(
  lifetime: AbortSignal,
  { renderer, envMapLoader }: WebGLSurface
) {
  if (lifetime.aborted || idle.has(lifetime)) return false
  const gl = renderer.getContext()
  if (!(gl instanceof WebGL2RenderingContext) || gl.isContextLost())
    return false

  envMapLoader.detach()
  const take = () => {
    clearTimeout(timer)
    lifetime.removeEventListener('abort', drop)
    renderer.domElement.removeEventListener('webglcontextlost', drop)
    idle.delete(lifetime)
    return { renderer, envMapLoader }
  }
  const drop = () => {
    take()
    envMapLoader.dispose()
    renderer.dispose().catch(reportRejection)
  }
  const timer = setTimeout(drop, idleMs)
  lifetime.addEventListener('abort', drop)
  renderer.domElement.addEventListener('webglcontextlost', drop)
  idle.set(lifetime, take)
  return true
}
