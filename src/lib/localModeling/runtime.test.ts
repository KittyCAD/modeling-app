import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import localModel from '@root/local-modeling-model.json'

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
    '@src/lib/localModeling/runtime'
  )
  const { localModelingReadinessSignal } = await import(
    '@src/lib/localModeling/readiness'
  )

  await preloadLocalModelingModel()

  expect(fetchModel).toHaveBeenCalledExactlyOnceWith(
    `zoo-mini-model://bundled/${localModel.filename}`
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
  const { preloadLocalModelingModel } = await import(
    '@src/lib/localModeling/runtime'
  )
  const { localModelingReadinessSignal } = await import(
    '@src/lib/localModeling/readiness'
  )

  await preloadLocalModelingModel()

  expect(loadModel).not.toHaveBeenCalled()
  expect(loadModelFromUrl).toHaveBeenCalledWith(
    localModel.url,
    expect.objectContaining({ useCache: true })
  )
  expect(localModelingReadinessSignal.value).toEqual({ status: 'ready' })
})

test('allows retry after a browser model download fails', async () => {
  window.electron = undefined
  loadModelFromUrl.mockRejectedValueOnce(new Error('download interrupted'))
  const { preloadLocalModelingModel } = await import(
    '@src/lib/localModeling/runtime'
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

test('uses the local model to propose a command, parameter, and scope', async () => {
  window.electron = undefined
  createChatCompletion
    .mockResolvedValueOnce({
      choices: [{ message: { content: '{"command":"Appearance"}' } }],
    })
    .mockResolvedValueOnce({
      choices: [
        {
          message: {
            content: '{"argument":"color","value":"blue","scope":"model"}',
          },
        },
      ],
    })
  const { prepareLocalModelingIntent } = await import(
    '@src/lib/localModeling/runtime'
  )

  const response = await prepareLocalModelingIntent(
    'Change the colour of this model to blue'
  )

  expect(JSON.parse(response)).toEqual({
    command: 'Appearance',
    argument: 'color',
    value: 'blue',
    scope: 'model',
  })
  expect(createChatCompletion).toHaveBeenCalledTimes(2)
  expect(
    createChatCompletion.mock.calls[0][0].response_format.json_schema.schema
  ).toMatchObject({ required: ['command'] })
  expect(
    createChatCompletion.mock.calls[1][0].response_format.json_schema.schema
  ).toMatchObject({ required: ['argument', 'value', 'scope'] })
})

test('skips the parameter pass when the local model rejects an operation', async () => {
  window.electron = undefined
  createChatCompletion.mockResolvedValueOnce({
    choices: [{ message: { content: '{"command":"unsupported"}' } }],
  })
  const { prepareLocalModelingIntent } = await import(
    '@src/lib/localModeling/runtime'
  )

  expect(await prepareLocalModelingIntent('Drill a 2 mm hole')).toBe(
    '{"command":"unsupported"}'
  )
  expect(createChatCompletion).toHaveBeenCalledOnce()
})
