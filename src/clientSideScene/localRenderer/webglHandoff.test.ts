import { afterEach, expect, it, vi } from 'vitest'
import { WebGPURenderer } from 'three/webgpu'
import { EnvMapLoader } from '@src/clientSideScene/localRenderer/EnvMapLoader'
import {
  offerSurface,
  takeSurface,
} from '@src/clientSideScene/localRenderer/webglHandoff'

function surface() {
  class Context {
    isContextLost = () => false
  }
  vi.stubGlobal('WebGL2RenderingContext', Context)
  const renderer = new WebGPURenderer()
  vi.spyOn(renderer, 'getContext').mockReturnValue(new Context())
  const disposeRenderer = vi
    .spyOn(renderer, 'dispose')
    .mockResolvedValue(undefined)
  const envMapLoader = new EnvMapLoader(renderer)
  const detach = vi.spyOn(envMapLoader, 'detach')
  const disposeLighting = vi.spyOn(envMapLoader, 'dispose')
  return { renderer, envMapLoader, disposeRenderer, disposeLighting, detach }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('hands lighting and its context to one successor within the same lifetime', () => {
  vi.useFakeTimers()
  const lifetime = new AbortController()
  const { signal } = lifetime
  const pair = surface()
  expect(offerSurface(signal, pair)).toBe(true)
  expect(pair.detach).toHaveBeenCalledOnce()
  expect(takeSurface(new AbortController().signal)).toBeUndefined()
  const next = takeSurface(signal)
  expect(next?.renderer).toBe(pair.renderer)
  expect(next?.envMapLoader).toBe(pair.envMapLoader)
  expect(takeSurface(signal)).toBeUndefined()
  lifetime.abort()
  vi.runAllTimers()
  expect(pair.disposeRenderer).not.toHaveBeenCalled()
  expect(offerSurface(signal, pair)).toBe(false)
})

it.each(['expiry', 'close', 'loss'])('drops idle resources on %s', (reason) => {
  vi.useFakeTimers()
  const lifetime = new AbortController()
  const pair = surface()
  expect(offerSurface(lifetime.signal, pair)).toBe(true)
  if (reason === 'close') lifetime.abort()
  if (reason === 'loss')
    pair.renderer.domElement.dispatchEvent(new Event('webglcontextlost'))
  if (reason === 'expiry') vi.advanceTimersByTime(15_000)
  expect(takeSurface(lifetime.signal)).toBeUndefined()
  lifetime.abort()
  vi.runAllTimers()
  expect(pair.disposeRenderer).toHaveBeenCalledOnce()
  expect(pair.disposeLighting).toHaveBeenCalledOnce()
})
