import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const loadModel = vi.hoisted(() => vi.fn())
const loadModelFromUrl = vi.hoisted(() => vi.fn())
const createChatCompletion = vi.hoisted(() => vi.fn())
const exit = vi.hoisted(() => vi.fn())

vi.mock('@wllama/wllama', () => ({
  Wllama: class {
    loadModel = loadModel
    loadModelFromUrl = loadModelFromUrl
    createChatCompletion = createChatCompletion
    setCompat = vi.fn()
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
  const { createLocalModelingModel } = await import(
    '@src/lib/localModeling/model'
  )
  const localModel = createLocalModelingModel()

  const response = await prepareLocalModelingIntent(
    localModel,
    'Change the colour of this model to blue'
  )

  expect(JSON.parse(response)).toEqual({
    command: 'Appearance',
    parameters: { argument: 'color', value: 'blue' },
    target: { scope: 'model' },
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
  const { createLocalModelingModel } = await import(
    '@src/lib/localModeling/model'
  )
  const localModel = createLocalModelingModel()

  expect(
    await prepareLocalModelingIntent(localModel, 'Drill a 2 mm hole')
  ).toBe('{"command":"unsupported"}')
  expect(createChatCompletion).toHaveBeenCalledOnce()
})
