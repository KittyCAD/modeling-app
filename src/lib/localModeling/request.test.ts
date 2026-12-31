import type { ModelingDocument } from '@src/lib/kcl/modeling/document'
import type { LocalModelingModel } from '@src/lib/localModeling/model'
import { beforeEach, expect, test, vi } from 'vitest'

const suggest = vi.hoisted(() => vi.fn())
const apply = vi.hoisted(() => vi.fn())

vi.mock('@src/lib/localModeling/command', () => ({
  suggestLocalModelingCommand: suggest,
}))
vi.mock('@src/lib/localModeling/apply', () => ({
  applyLocalModelingSuggestion: apply,
}))

import { runLocalModelingRequest } from '@src/lib/localModeling/request'

beforeEach(() => {
  suggest.mockReset()
  apply.mockReset()
})

test('does not activate commands for a replacement document with identical code', async () => {
  const pending = Promise.withResolvers<unknown>()
  suggest.mockReturnValueOnce(pending.promise)
  apply.mockImplementationOnce(
    (
      _suggestion: unknown,
      _selection: unknown,
      _signal: unknown,
      getContextChange: () => string | undefined
    ) => ({ status: 'unavailable', reason: getContextChange() })
  )
  const first = {
    signal: new AbortController().signal,
    getNumericParameterNames: () => ['blockHeight'],
  } as unknown as ModelingDocument
  const second = {
    signal: new AbortController().signal,
    getNumericParameterNames: () => ['blockHeight'],
  } as unknown as ModelingDocument
  let current = first
  const activate = vi.fn()
  const request = runLocalModelingRequest(
    {} as LocalModelingModel,
    'Change blockHeight to 20mm',
    {
      getCurrentCode: () => 'blockHeight = 12mm',
      getCurrentFilePath: () => 'main.kcl',
      getSelection: () => null,
      getCurrentModelingDocument: () => current,
      activateCurrentModelingCommands: activate,
    },
    new AbortController().signal
  )
  await vi.waitFor(() => expect(suggest).toHaveBeenCalledOnce())
  current = second
  pending.resolve({
    status: 'suggested',
    suggestion: {
      command: 'parameter.edit',
      argument: 'value',
      expression: '20mm',
      scope: 'named',
      targetName: 'blockHeight',
    },
  })
  expect(await request).toEqual({ status: 'unavailable', reason: 'file' })
  expect(activate).not.toHaveBeenCalled()
})

test('does not apply a request to a replacement legacy editor with identical code', async () => {
  const pending = Promise.withResolvers<unknown>()
  suggest.mockReturnValueOnce(pending.promise)
  apply.mockImplementationOnce(
    (
      _suggestion: unknown,
      _selection: unknown,
      _signal: unknown,
      getContextChange: () => string | undefined
    ) => ({ status: 'unavailable', reason: getContextChange() })
  )
  let currentEditor: object = {}
  const activate = vi.fn()
  const request = runLocalModelingRequest(
    {} as LocalModelingModel,
    'Change this model to blue',
    {
      getCurrentCode: () => 'block = extrude(region001, length = 12mm)',
      getCurrentFilePath: () => 'main.kcl',
      getSelection: () => null,
      getCurrentEditorIdentity: () => currentEditor,
      activateCurrentModelingCommands: activate,
    },
    new AbortController().signal
  )
  await vi.waitFor(() => expect(suggest).toHaveBeenCalledOnce())
  currentEditor = {}
  pending.resolve({
    status: 'suggested',
    suggestion: {
      command: 'Appearance',
      argument: 'color',
      expression: '#0000FF',
      scope: 'model',
    },
  })
  expect(await request).toEqual({ status: 'unavailable', reason: 'file' })
  expect(activate).not.toHaveBeenCalled()
})

test('does not apply a proposal after the signed-in account changes', async () => {
  const pending = Promise.withResolvers<unknown>()
  suggest.mockReturnValueOnce(pending.promise)
  apply.mockImplementationOnce(
    (
      _suggestion: unknown,
      _selection: unknown,
      _signal: unknown,
      getContextChange: () => string | undefined
    ) => ({ status: 'unavailable', reason: getContextChange() })
  )
  let accountId = 'alice'
  const activate = vi.fn()
  const request = runLocalModelingRequest(
    {} as LocalModelingModel,
    'Change this model to blue',
    {
      getCurrentCode: () => 'block = extrude(region001, length = 12mm)',
      getCurrentFilePath: () => 'main.kcl',
      getSelection: () => null,
      getCurrentAccountId: () => accountId,
      activateCurrentModelingCommands: activate,
    },
    new AbortController().signal
  )
  await vi.waitFor(() => expect(suggest).toHaveBeenCalledOnce())
  accountId = 'bob'
  pending.resolve({
    status: 'suggested',
    suggestion: {
      command: 'Appearance',
      argument: 'color',
      expression: '#0000FF',
      scope: 'model',
    },
  })
  expect(await request).toEqual({ status: 'unavailable', reason: 'account' })
  expect(activate).not.toHaveBeenCalled()
})
