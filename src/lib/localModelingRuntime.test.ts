import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const loadModelFromUrl = vi.hoisted(() => vi.fn())
const exit = vi.hoisted(() => vi.fn())

vi.mock('@wllama/wllama', () => ({
  Wllama: class {
    loadModelFromUrl = loadModelFromUrl
    exit = exit
  },
}))

beforeEach(() => {
  vi.resetModules()
  loadModelFromUrl.mockReset().mockResolvedValue(undefined)
  exit.mockReset().mockResolvedValue(undefined)
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockImplementation(
        async () => new Response(new Blob(['adapter']), { status: 200 })
      )
  )
})

afterEach(() => vi.unstubAllGlobals())

test('preloads the browser model once and reports readiness', async () => {
  const { preloadLocalKclModel } = await import('@src/lib/localModelingRuntime')
  const { localKclReadinessSignal } = await import('@src/lib/localKclReadiness')

  await Promise.all([preloadLocalKclModel(), preloadLocalKclModel()])

  expect(fetch).toHaveBeenCalledOnce()
  expect(loadModelFromUrl).toHaveBeenCalledOnce()
  expect(loadModelFromUrl).toHaveBeenCalledWith(
    expect.stringContaining('qwen2.5-coder-1.5b-instruct-q4_k_m.gguf'),
    expect.objectContaining({ useCache: true })
  )
  expect(localKclReadinessSignal.value).toEqual({ status: 'ready' })

  await preloadLocalKclModel()
  expect(loadModelFromUrl).toHaveBeenCalledOnce()
})

test('reports a download failure and allows retry', async () => {
  loadModelFromUrl.mockRejectedValueOnce(new Error('download interrupted'))
  const { preloadLocalKclModel } = await import('@src/lib/localModelingRuntime')
  const { localKclReadinessSignal } = await import('@src/lib/localKclReadiness')

  await expect(preloadLocalKclModel()).rejects.toThrow('download interrupted')
  expect(localKclReadinessSignal.value).toEqual({
    status: 'error',
    reason: 'download interrupted',
  })

  await preloadLocalKclModel()
  expect(loadModelFromUrl).toHaveBeenCalledTimes(2)
  expect(localKclReadinessSignal.value).toEqual({ status: 'ready' })
})
