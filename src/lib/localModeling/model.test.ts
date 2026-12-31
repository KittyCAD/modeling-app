import localModel from '@root/local-modeling-model.json'
import vercel from '@root/vercel.json'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const loadModel = vi.hoisted(() => vi.fn())
const loadModelFromUrl = vi.hoisted(() => vi.fn())
const createChatCompletion = vi.hoisted(() => vi.fn())
const setCompat = vi.hoisted(() => vi.fn())
const exit = vi.hoisted(() => vi.fn())

vi.mock('@wllama/wllama', () => ({
  Wllama: class {
    loadModel = loadModel
    loadModelFromUrl = loadModelFromUrl
    createChatCompletion = createChatCompletion
    setCompat = setCompat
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

test('reports ready only after the first inference has warmed the model', async () => {
  window.electron = undefined
  const warmup = Promise.withResolvers<unknown>()
  createChatCompletion.mockReturnValueOnce(warmup.promise)
  const { createLocalModelingModel } = await import(
    '@src/lib/localModeling/model'
  )
  const model = createLocalModelingModel()

  const loading = model.preload()
  await vi.waitFor(() => expect(createChatCompletion).toHaveBeenCalledOnce())
  expect(model.readiness.value).toEqual({ status: 'loading' })
  warmup.resolve(undefined)
  await loading

  expect(model.readiness.value).toEqual({ status: 'ready' })
})

beforeEach(() => {
  vi.resetModules()
  loadModel.mockReset().mockResolvedValue(undefined)
  loadModelFromUrl.mockReset().mockResolvedValue(undefined)
  createChatCompletion.mockReset()
  setCompat.mockReset()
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
  const { createLocalModelingModel } = await import(
    '@src/lib/localModeling/model'
  )
  const model = createLocalModelingModel()

  await model.preload()

  expect(fetchModel).toHaveBeenCalledExactlyOnceWith(
    `zoo-mini-model://bundled/${localModel.filename}`,
    { signal: expect.any(AbortSignal) }
  )
  expect(loadModel).toHaveBeenCalledWith([expect.any(Blob)], {
    n_gpu_layers: 0,
    n_ctx: 1024,
  })
  expect(loadModelFromUrl).not.toHaveBeenCalled()
  expect(setCompat).toHaveBeenCalledExactlyOnceWith({
    wasm: expect.any(String),
  })
  expect(setCompat.mock.calls[0][0].wasm).not.toContain('cdn.jsdelivr.net')
  expect(model.readiness.value).toEqual({ status: 'ready' })

  await model.preload()
  expect(fetchModel).toHaveBeenCalledOnce()
})

test('preloads and caches the model for Vercel browser sessions', async () => {
  window.electron = undefined
  vi.stubEnv('VERCEL_ENV', 'preview')
  const { createLocalModelingModel } = await import(
    '@src/lib/localModeling/model'
  )
  const model = createLocalModelingModel()

  await model.preload()

  expect(loadModel).not.toHaveBeenCalled()
  expect(loadModelFromUrl).toHaveBeenCalledWith(
    `/mini-models/${localModel.sha256}/${localModel.filename}`,
    expect.objectContaining({ useCache: true })
  )
  expect(new URL(setCompat.mock.calls[0][0].wasm, location.href).origin).toBe(
    location.origin
  )
  expect(model.readiness.value).toEqual({ status: 'ready' })
})

test('uses the upstream model only for local development without an asset path', async () => {
  window.electron = undefined
  const { createLocalModelingModel } = await import(
    '@src/lib/localModeling/model'
  )
  const model = createLocalModelingModel()

  await model.preload()

  expect(loadModelFromUrl).toHaveBeenCalledWith(
    localModel.url,
    expect.objectContaining({ useCache: true })
  )
})

test('loads a pinned model from a same-origin asset path', async () => {
  window.electron = undefined
  vi.stubEnv('VITE_LOCAL_MODEL_ASSET_PATH', '/mini-models/')
  const { createLocalModelingModel } = await import(
    '@src/lib/localModeling/model'
  )
  const model = createLocalModelingModel()

  await model.preload()

  expect(loadModelFromUrl).toHaveBeenCalledWith(
    `/mini-models/${localModel.sha256}/${localModel.filename}`,
    expect.objectContaining({ useCache: true })
  )
})

test('rejects a cross-origin model asset path', async () => {
  window.electron = undefined
  vi.stubEnv('VITE_LOCAL_MODEL_ASSET_PATH', '//other.example/models')
  const { createLocalModelingModel } = await import(
    '@src/lib/localModeling/model'
  )
  const model = createLocalModelingModel()

  await expect(model.preload()).rejects.toThrow(
    'The mini model asset path must be same-origin'
  )
  expect(loadModelFromUrl).not.toHaveBeenCalled()
})

test('production web does not fall back to the upstream model URL', async () => {
  window.electron = undefined
  vi.stubEnv('MODE', 'production')
  const { createLocalModelingModel } = await import(
    '@src/lib/localModeling/model'
  )
  const model = createLocalModelingModel()

  await expect(model.preload()).rejects.toThrow(
    'The production mini model asset path is not configured'
  )
  expect(loadModelFromUrl).not.toHaveBeenCalled()
})

test('allows retry after a browser model download fails', async () => {
  window.electron = undefined
  loadModelFromUrl.mockRejectedValueOnce(new Error('download interrupted'))
  const { createLocalModelingModel } = await import(
    '@src/lib/localModeling/model'
  )
  const model = createLocalModelingModel()

  await expect(model.preload()).rejects.toThrow('download interrupted')
  expect(model.readiness.value).toEqual({
    status: 'error',
    reason: 'download interrupted',
  })

  await model.preload()
  expect(loadModelFromUrl).toHaveBeenCalledTimes(2)
  expect(model.readiness.value).toEqual({ status: 'ready' })
})

test('releases a loaded model and permits a new session to preload it', async () => {
  window.electron = undefined
  const { createLocalModelingModel } = await import(
    '@src/lib/localModeling/model'
  )
  const model = createLocalModelingModel()

  await model.preload()
  await model.dispose()

  expect(exit).toHaveBeenCalledOnce()
  expect(model.readiness.value).toEqual({ status: 'idle' })
  await model.preload()
  expect(loadModelFromUrl).toHaveBeenCalledTimes(2)
  expect(model.readiness.value).toEqual({ status: 'ready' })
})

test('keeps model instances and readiness independent across owners', async () => {
  window.electron = undefined
  const { createLocalModelingModel } = await import(
    '@src/lib/localModeling/model'
  )
  const first = createLocalModelingModel()
  const second = createLocalModelingModel()

  await first.preload()
  await second.preload()
  expect(loadModelFromUrl).toHaveBeenCalledTimes(2)
  expect(first.readiness.value).toEqual({ status: 'ready' })
  expect(second.readiness.value).toEqual({ status: 'ready' })

  await first.dispose()
  expect(exit).toHaveBeenCalledOnce()
  expect(first.readiness.value).toEqual({ status: 'idle' })
  expect(second.readiness.value).toEqual({ status: 'ready' })
  expect(await second.withModel(async () => 'second')).toBe('second')
  await second.dispose()
  expect(exit).toHaveBeenCalledTimes(2)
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
  const { createLocalModelingModel } = await import(
    '@src/lib/localModeling/model'
  )
  const model = createLocalModelingModel()

  const loading = model.preload()
  await vi.waitFor(() => expect(loadModelFromUrl).toHaveBeenCalledOnce())
  const stopped = model.dispose()
  await expect(loading).rejects.toMatchObject({ name: 'AbortError' })
  await stopped

  expect(exit).toHaveBeenCalledOnce()
  expect(model.readiness.value).toEqual({ status: 'idle' })
})

test('cancels a waiting request without stopping the shared model preload', async () => {
  window.electron = undefined
  const loading = Promise.withResolvers<undefined>()
  loadModelFromUrl.mockReturnValueOnce(loading.promise)
  const { createLocalModelingModel } = await import(
    '@src/lib/localModeling/model'
  )
  const model = createLocalModelingModel()
  const controller = new AbortController()
  const run = vi.fn()
  const request = model.withModel(run, controller.signal)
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
  await model.preload()
  expect(run).not.toHaveBeenCalled()
  expect(loadModelFromUrl).toHaveBeenCalledOnce()
})

test('serializes inference on the shared model', async () => {
  window.electron = undefined
  const { createLocalModelingModel } = await import(
    '@src/lib/localModeling/model'
  )
  const model = createLocalModelingModel()
  await model.preload()

  const started = Promise.withResolvers<undefined>()
  let finishFirst: () => void = () => undefined
  const first = model.withModel(
    () =>
      new Promise<string>((resolve) => {
        finishFirst = () => resolve('first')
        started.resolve(undefined)
      })
  )
  await started.promise
  const secondRun = vi.fn().mockResolvedValue('second')
  const second = model.withModel(secondRun)
  await Promise.resolve()
  expect(secondRun).not.toHaveBeenCalled()

  finishFirst()
  expect(await first).toBe('first')
  expect(await second).toBe('second')
  expect(secondRun).toHaveBeenCalledOnce()
})

test('a cancelled queued request does not run or block the next request', async () => {
  window.electron = undefined
  const { createLocalModelingModel } = await import(
    '@src/lib/localModeling/model'
  )
  const model = createLocalModelingModel()
  await model.preload()

  const started = Promise.withResolvers<undefined>()
  const finish = Promise.withResolvers<undefined>()
  const first = model.withModel(async () => {
    started.resolve(undefined)
    await finish.promise
  })
  await started.promise

  const controller = new AbortController()
  const cancelledRun = vi.fn()
  const cancelled = model.withModel(cancelledRun, controller.signal)
  controller.abort()
  await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' })
  expect(cancelledRun).not.toHaveBeenCalled()

  const nextRun = vi.fn().mockResolvedValue('next')
  const next = model.withModel(nextRun)
  finish.resolve(undefined)
  await first
  expect(await next).toBe('next')
})

test('cancels inference and waits before releasing the model', async () => {
  window.electron = undefined
  const { createLocalModelingModel } = await import(
    '@src/lib/localModeling/model'
  )
  const model = createLocalModelingModel()
  await model.preload()

  const started = Promise.withResolvers<undefined>()
  const inference = model.withModel(async (_model, signal) => {
    started.resolve(undefined)
    await new Promise<void>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), {
        once: true,
      })
    })
  })
  await started.promise
  const disposed = model.dispose()
  expect(exit).not.toHaveBeenCalled()
  await expect(inference).rejects.toMatchObject({ name: 'AbortError' })
  await disposed
  expect(exit).toHaveBeenCalledOnce()
})
