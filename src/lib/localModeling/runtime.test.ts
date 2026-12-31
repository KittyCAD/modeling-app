import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { LocalModelingModel } from '@src/lib/localModeling/model'
import type { Wllama } from '@wllama/wllama'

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

function testModel(): LocalModelingModel {
  return {
    withModel: <T>(run: (model: Wllama, signal: AbortSignal) => Promise<T>) =>
      run(
        { createChatCompletion } as unknown as Wllama,
        new AbortController().signal
      ),
  } as LocalModelingModel
}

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
  const localModel = testModel()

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
  ).toMatchObject({
    required: ['command'],
    properties: {
      command: {
        enum: ['Appearance', 'unsupported'],
      },
    },
  })
  expect(
    createChatCompletion.mock.calls[0][0].messages[1].content
  ).not.toContain('Choose one:')
  expect(
    createChatCompletion.mock.calls[1][0].response_format.json_schema.schema
  ).toMatchObject({ required: ['argument', 'value', 'scope'] })
})

test('constrains Qwen to current numeric parameter names', async () => {
  window.electron = undefined
  createChatCompletion
    .mockResolvedValueOnce({
      choices: [{ message: { content: '{"command":"parameter.edit"}' } }],
    })
    .mockResolvedValueOnce({
      choices: [
        {
          message: {
            content:
              '{"argument":"value","value":"10 mm","scope":"named","targetName":"blockHeight"}',
          },
        },
      ],
    })
  const { prepareLocalModelingIntent } = await import(
    '@src/lib/localModeling/runtime'
  )

  const response = await prepareLocalModelingIntent(
    testModel(),
    'Change Height to 10 mm',
    undefined,
    ['blockWidth', 'blockDepth', 'blockHeight']
  )

  expect(JSON.parse(response).target).toEqual({
    scope: 'named',
    name: 'blockHeight',
  })
  expect(
    createChatCompletion.mock.calls[1][0].response_format.json_schema.schema
      .properties.targetName.enum
  ).toEqual(['blockWidth', 'blockDepth', 'blockHeight', 'unsupported'])
  expect(createChatCompletion.mock.calls[1][0].messages[0].content).toContain(
    'blockHeight'
  )
  expect(createChatCompletion.mock.calls[0][0].messages[1].content).toContain(
    'blockHeight'
  )
  expect(
    createChatCompletion.mock.calls[0][0].response_format.json_schema.schema
      .properties.command.enum
  ).toEqual(['parameter.edit', 'unsupported'])
})

test('does not offer parameter edits without an executed parameter', async () => {
  window.electron = undefined
  createChatCompletion.mockResolvedValueOnce({
    choices: [{ message: { content: '{"command":"unsupported"}' } }],
  })
  const { prepareLocalModelingIntent } = await import(
    '@src/lib/localModeling/runtime'
  )

  await prepareLocalModelingIntent(testModel(), 'Change Height to 10 mm')

  const commands =
    createChatCompletion.mock.calls[0][0].response_format.json_schema.schema
      .properties.command.enum
  expect(commands).not.toContain('parameter.edit')
  expect(createChatCompletion).toHaveBeenCalledOnce()
})

test.each([
  ['Make the selected body blue', 'color'],
  ['Set backface color of this body to blue', 'backfaceColor'],
])(
  'keeps explicit Appearance properties aligned for %s',
  async (request, argument) => {
    window.electron = undefined
    createChatCompletion
      .mockResolvedValueOnce({
        choices: [{ message: { content: '{"command":"Appearance"}' } }],
      })
      .mockResolvedValueOnce({
        choices: [
          {
            message: {
              content: JSON.stringify({
                argument,
                value: 'blue',
                scope: 'selected',
              }),
            },
          },
        ],
      })
    const { prepareLocalModelingIntent } = await import(
      '@src/lib/localModeling/runtime'
    )

    await prepareLocalModelingIntent(testModel(), request)

    expect(
      createChatCompletion.mock.calls[1][0].response_format.json_schema.schema
        .properties.argument.enum
    ).toEqual([argument])
  }
)

test('constrains transparency requests to opacity', async () => {
  window.electron = undefined
  createChatCompletion
    .mockResolvedValueOnce({
      choices: [{ message: { content: '{"command":"Appearance"}' } }],
    })
    .mockResolvedValueOnce({
      choices: [
        {
          message: {
            content: '{"argument":"opacity","value":"40%","scope":"selected"}',
          },
        },
      ],
    })
  const { prepareLocalModelingIntent } = await import(
    '@src/lib/localModeling/runtime'
  )
  const response = await prepareLocalModelingIntent(
    testModel(),
    'Make this body 40% transparent'
  )
  expect(JSON.parse(response)).toEqual({
    command: 'Appearance',
    parameters: { argument: 'opacity', value: '40%' },
    target: { scope: 'selected' },
  })
  expect(
    createChatCompletion.mock.calls[1][0].response_format.json_schema.schema
      .properties.argument.enum
  ).toEqual(['opacity'])
})

test('skips the parameter pass when the local model rejects an operation', async () => {
  window.electron = undefined
  createChatCompletion.mockResolvedValueOnce({
    choices: [{ message: { content: '{"command":"unsupported"}' } }],
  })
  const { prepareLocalModelingIntent } = await import(
    '@src/lib/localModeling/runtime'
  )
  const localModel = testModel()

  expect(
    await prepareLocalModelingIntent(localModel, 'Drill a 2 mm hole')
  ).toBe('{"command":"unsupported"}')
  expect(createChatCompletion).toHaveBeenCalledOnce()
})
