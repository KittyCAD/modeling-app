import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import localModel from '@root/local-modeling-model.json'
import vercel from '@root/vercel.json'

const loadModel = vi.hoisted(() => vi.fn())
const loadModelFromUrl = vi.hoisted(() => vi.fn())
const createChatCompletion = vi.hoisted(() => vi.fn())
const exit = vi.hoisted(() => vi.fn())

vi.mock('@wllama/wllama', () => ({
  Wllama: class {
    loadModel = loadModel
    loadModelFromUrl = loadModelFromUrl
    createChatCompletion = createChatCompletion
    exit = exit
  },
}))

const originalElectron = window.electron

test('Vercel routes the pinned model through the owned asset endpoint', () => {
  const path = `/mini-models/${localModel.sha256}/${localModel.filename}`
  expect(vercel.rewrites).toContainEqual({
    source: path,
    destination: `https://dl.zoo.dev${path}`,
  })
})

beforeEach(() => {
  vi.resetModules()
  loadModel.mockReset().mockResolvedValue(undefined)
  loadModelFromUrl.mockReset().mockResolvedValue(undefined)
  createChatCompletion.mockReset()
  exit.mockReset().mockResolvedValue(undefined)
})

afterEach(() => {
  window.electron = originalElectron
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

test('preloads the installed Desktop model without a remote request', async () => {
  window.electron = {} as NonNullable<typeof window.electron>
  const fetchModel = vi.fn().mockResolvedValue(
    new Response(new Blob(['bundled model']), {
      status: 200,
    })
  )
  vi.stubGlobal('fetch', fetchModel)
  const { preloadLocalModelingModel } = await import(
    '@src/lib/localModeling/model'
  )
  const { localModelingReadinessSignal } = await import(
    '@src/lib/localModeling/readiness'
  )

  await preloadLocalModelingModel()

  expect(fetchModel).toHaveBeenCalledExactlyOnceWith(
    `zoo-mini-model://bundled/${localModel.filename}`,
    { signal: expect.any(AbortSignal) }
  )
  expect(loadModel).toHaveBeenCalledWith([expect.any(Blob)], {
    n_gpu_layers: 0,
    n_ctx: 1024,
  })
  expect(loadModelFromUrl).not.toHaveBeenCalled()
  expect(localModelingReadinessSignal.value).toEqual({ status: 'ready' })

  await preloadLocalModelingModel()
  expect(fetchModel).toHaveBeenCalledOnce()
})

test('preloads and caches the model for Vercel browser sessions', async () => {
  window.electron = undefined
  vi.stubEnv('VERCEL_ENV', 'preview')
  const { preloadLocalModelingModel } = await import(
    '@src/lib/localModeling/model'
  )
  const { localModelingReadinessSignal } = await import(
    '@src/lib/localModeling/readiness'
  )

  await preloadLocalModelingModel()

  expect(loadModel).not.toHaveBeenCalled()
  expect(loadModelFromUrl).toHaveBeenCalledWith(
    `/mini-models/${localModel.sha256}/${localModel.filename}`,
    expect.objectContaining({ useCache: true })
  )
  expect(localModelingReadinessSignal.value).toEqual({ status: 'ready' })
})

test('uses the upstream model only for local development without an asset path', async () => {
  window.electron = undefined
  const { preloadLocalModelingModel } = await import(
    '@src/lib/localModeling/model'
  )

  await preloadLocalModelingModel()

  expect(loadModelFromUrl).toHaveBeenCalledWith(
    localModel.url,
    expect.objectContaining({ useCache: true })
  )
})

test('loads a pinned model from a same-origin asset path', async () => {
  window.electron = undefined
  vi.stubEnv('VITE_LOCAL_MODEL_ASSET_PATH', '/mini-models/')
  const { preloadLocalModelingModel } = await import(
    '@src/lib/localModeling/model'
  )

  await preloadLocalModelingModel()

  expect(loadModelFromUrl).toHaveBeenCalledWith(
    `/mini-models/${localModel.sha256}/${localModel.filename}`,
    expect.objectContaining({ useCache: true })
  )
})

test('rejects a cross-origin model asset path', async () => {
  window.electron = undefined
  vi.stubEnv('VITE_LOCAL_MODEL_ASSET_PATH', '//other.example/models')
  const { preloadLocalModelingModel } = await import(
    '@src/lib/localModeling/model'
  )

  await expect(preloadLocalModelingModel()).rejects.toThrow(
    'The mini model asset path must be same-origin'
  )
  expect(loadModelFromUrl).not.toHaveBeenCalled()
})

test('production web does not fall back to the upstream model URL', async () => {
  window.electron = undefined
  vi.stubEnv('MODE', 'production')
  const { preloadLocalModelingModel } = await import(
    '@src/lib/localModeling/model'
  )

  await expect(preloadLocalModelingModel()).rejects.toThrow(
    'The production mini model asset path is not configured'
  )
  expect(loadModelFromUrl).not.toHaveBeenCalled()
})

test('allows retry after a browser model download fails', async () => {
  window.electron = undefined
  loadModelFromUrl.mockRejectedValueOnce(new Error('download interrupted'))
  const { preloadLocalModelingModel } = await import(
    '@src/lib/localModeling/model'
  )
  const { localModelingReadinessSignal } = await import(
    '@src/lib/localModeling/readiness'
  )

  await expect(preloadLocalModelingModel()).rejects.toThrow(
    'download interrupted'
  )
  expect(localModelingReadinessSignal.value).toEqual({
    status: 'error',
    reason: 'download interrupted',
  })

  await preloadLocalModelingModel()
  expect(loadModelFromUrl).toHaveBeenCalledTimes(2)
  expect(localModelingReadinessSignal.value).toEqual({ status: 'ready' })
})

test('releases a loaded model and permits a new session to preload it', async () => {
  window.electron = undefined
  const { preloadLocalModelingModel, disposeLocalModelingModel } = await import(
    '@src/lib/localModeling/model'
  )
  const { localModelingReadinessSignal } = await import(
    '@src/lib/localModeling/readiness'
  )

  await preloadLocalModelingModel()
  await disposeLocalModelingModel()

  expect(exit).toHaveBeenCalledOnce()
  expect(localModelingReadinessSignal.value).toEqual({ status: 'idle' })
  await preloadLocalModelingModel()
  expect(loadModelFromUrl).toHaveBeenCalledTimes(2)
  expect(localModelingReadinessSignal.value).toEqual({ status: 'ready' })
})

test('aborts a browser download when its owner is disposed', async () => {
  window.electron = undefined
  loadModelFromUrl.mockImplementationOnce(
    (_url: string, options: { signal: AbortSignal }) =>
      new Promise<void>((_resolve, reject) => {
        options.signal.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'))
        })
      })
  )
  const { preloadLocalModelingModel, disposeLocalModelingModel } = await import(
    '@src/lib/localModeling/model'
  )
  const { localModelingReadinessSignal } = await import(
    '@src/lib/localModeling/readiness'
  )

  const loading = preloadLocalModelingModel()
  const stopped = disposeLocalModelingModel()
  await expect(loading).rejects.toMatchObject({ name: 'AbortError' })
  await stopped

  expect(exit).toHaveBeenCalledOnce()
  expect(localModelingReadinessSignal.value).toEqual({ status: 'idle' })
})

test('cancels a waiting request without stopping the shared model preload', async () => {
  window.electron = undefined
  const loading = Promise.withResolvers<undefined>()
  loadModelFromUrl.mockReturnValueOnce(loading.promise)
  const { preloadLocalModelingModel, withLocalModelingModel } = await import(
    '@src/lib/localModeling/model'
  )
  const controller = new AbortController()
  const run = vi.fn()
  const request = withLocalModelingModel(run, controller.signal)
  const outcome = request.then(
    () => 'ran',
    () => 'cancelled'
  )

  controller.abort()
  const beforeReady = await Promise.race([
    outcome,
    new Promise<string>((resolve) => setTimeout(() => resolve('waiting'), 100)),
  ])
  loading.resolve(undefined)

  expect(beforeReady).toBe('cancelled')
  await expect(request).rejects.toMatchObject({ name: 'AbortError' })
  await preloadLocalModelingModel()
  expect(run).not.toHaveBeenCalled()
  expect(loadModelFromUrl).toHaveBeenCalledOnce()
})

test('serializes inference on the shared model', async () => {
  window.electron = undefined
  const { preloadLocalModelingModel, withLocalModelingModel } = await import(
    '@src/lib/localModeling/model'
  )
  await preloadLocalModelingModel()

  const started = Promise.withResolvers<undefined>()
  let finishFirst: () => void = () => undefined
  const first = withLocalModelingModel(
    () =>
      new Promise<string>((resolve) => {
        finishFirst = () => resolve('first')
        started.resolve(undefined)
      })
  )
  await started.promise
  const secondRun = vi.fn().mockResolvedValue('second')
  const second = withLocalModelingModel(secondRun)
  await Promise.resolve()
  expect(secondRun).not.toHaveBeenCalled()

  finishFirst()
  expect(await first).toBe('first')
  expect(await second).toBe('second')
  expect(secondRun).toHaveBeenCalledOnce()
})

test('a cancelled queued request does not run or block the next request', async () => {
  window.electron = undefined
  const { preloadLocalModelingModel, withLocalModelingModel } = await import(
    '@src/lib/localModeling/model'
  )
  await preloadLocalModelingModel()

  const started = Promise.withResolvers<undefined>()
  const finish = Promise.withResolvers<undefined>()
  const first = withLocalModelingModel(async () => {
    started.resolve(undefined)
    await finish.promise
  })
  await started.promise

  const controller = new AbortController()
  const cancelledRun = vi.fn()
  const cancelled = withLocalModelingModel(cancelledRun, controller.signal)
  controller.abort()
  await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' })
  expect(cancelledRun).not.toHaveBeenCalled()

  const nextRun = vi.fn().mockResolvedValue('next')
  const next = withLocalModelingModel(nextRun)
  finish.resolve(undefined)
  await first
  expect(await next).toBe('next')
})

test('cancels inference and waits before releasing the model', async () => {
  window.electron = undefined
  const {
    preloadLocalModelingModel,
    withLocalModelingModel,
    disposeLocalModelingModel,
  } = await import('@src/lib/localModeling/model')
  await preloadLocalModelingModel()

  const started = Promise.withResolvers<undefined>()
  const inference = withLocalModelingModel(async (_model, signal) => {
    started.resolve(undefined)
    await new Promise<void>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), {
        once: true,
      })
    })
  })
  await started.promise
  const disposed = disposeLocalModelingModel()
  expect(exit).not.toHaveBeenCalled()
  await expect(inference).rejects.toMatchObject({ name: 'AbortError' })
  await disposed
  expect(exit).toHaveBeenCalledOnce()
})
