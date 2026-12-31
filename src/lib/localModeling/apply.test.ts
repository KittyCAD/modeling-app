import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { Operation } from '@rust/kcl-lib/bindings/Operation'
import type { Selections } from '@src/machines/modelingSharedTypes'

const commandSnapshot = vi.hoisted(() => vi.fn())
const sendCommand = vi.hoisted(() => vi.fn())
const runCommand = vi.hoisted(() => vi.fn())
const filterDialogSelection = vi.hoisted(() => vi.fn())
const initializeArguments = vi.hoisted(() => vi.fn())
const resolveArguments = vi.hoisted(() => vi.fn())
const getBodiesFromArtifactGraph = vi.hoisted(() => vi.fn())
const getCodeRefsByArtifactId = vi.hoisted(() => vi.fn())
const indexHideOperations = vi.hoisted(() => vi.fn())
const enterEditFlow = vi.hoisted(() => vi.fn())
const kclManager = vi.hoisted(() => ({
  ast: {},
  artifactGraph: {},
  rustContext: {},
  code: 'original KCL',
  lastSuccessfulCode: 'original KCL',
  path: 'main.kcl',
  fileNames: {},
  operations: [] as Operation[],
  lastSuccessfulOperations: { map: {} },
  execStateSignal: { value: { operations: { map: {} } } },
}))

vi.mock('@src/components/ModelingDialog/arguments', () => ({
  filterDialogSelection,
  hasValue: () => true,
  initializeArguments,
  resolveArguments,
}))

vi.mock('@src/lang/std/artifactGraph', () => ({
  getBodiesFromArtifactGraph,
  getCodeRefsByArtifactId,
}))

vi.mock('@src/lib/operations', () => ({ indexHideOperations, enterEditFlow }))
vi.mock('@src/lib/commands/operation', () => ({ runCommand }))

vi.mock('@src/lib/boot', () => ({
  app: {
    commands: {
      actor: { getSnapshot: commandSnapshot },
      send: sendCommand,
    },
    singletons: {
      kclManager: {
        ast: {},
        artifactGraph: {},
        code: 'another modeling view',
        lastSuccessfulCode: 'another modeling view',
      },
    },
    rustContext: {},
  },
}))

import { applyLocalModelingSuggestion } from '@src/lib/localModeling/apply'

beforeEach(() => {
  commandSnapshot.mockReset()
  sendCommand.mockReset()
  runCommand.mockReset()
  filterDialogSelection.mockReset()
  initializeArguments.mockReset()
  resolveArguments.mockReset()
  getBodiesFromArtifactGraph.mockReset()
  getCodeRefsByArtifactId.mockReset()
  indexHideOperations.mockReset().mockReturnValue(new Map())
  enterEditFlow.mockReset().mockReturnValue({
    type: 'Find and select command',
    data: { argDefaultValues: {} },
  })
  kclManager.code = 'original KCL'
  kclManager.lastSuccessfulCode = 'original KCL'
  kclManager.operations = []
})

function appearanceOperation(
  ids: string[],
  extras: string[] = [],
  nodeIndex = 4
): Operation {
  return {
    type: 'StdLibCall',
    name: 'appearance',
    unlabeledArg: {
      sourceRange: [0, 0, 0],
      value:
        ids.length === 1
          ? { type: 'Solid', value: { artifactId: ids[0] } }
          : {
              type: 'Array',
              value: ids.map((id) => ({
                type: 'Solid',
                value: { artifactId: id },
              })),
            },
    },
    labeledArgs: Object.fromEntries(
      ['color', ...extras].map((name) => [
        name,
        { sourceRange: [0, 0, 0], value: { type: 'String', value: '' } },
      ])
    ),
    nodePath: {
      steps: [
        { type: 'ProgramBodyItem', index: nodeIndex },
        { type: 'ExpressionStatementExpr' },
      ],
    },
    sourceRange: [0, 0, 0],
  }
}

function selectedBody(id: string): Selections {
  return {
    graphSelections: [{ artifact: { id, type: 'sweep' } }],
    otherSelections: [],
  } as unknown as Selections
}

function prepareAppearance() {
  const selection = {
    graphSelections: [{ engineEntityId: 'selected-solid' }],
    otherSelections: [],
  }
  let modelState = 'idle'
  let completeRun: (() => void) | undefined
  const modelListeners = new Set<(snapshot: unknown) => void>()
  const modelActor = {
    getSnapshot: () => ({
      matches: (state: string) => state === modelState,
      _nodes: [{ ownEvents: ['Appearance'] }],
      can: (event: { type: string }) => event.type === 'Appearance',
      context: { kclManager },
    }),
    subscribe: (observer: { next: (snapshot: unknown) => void }) => {
      modelListeners.add(observer.next)
      return { unsubscribe: () => modelListeners.delete(observer.next) }
    },
  }
  const command = {
    name: 'Appearance',
    groupId: 'modeling',
    useModelingDialog: true,
    needsReview: true,
    reviewValidation: vi.fn().mockResolvedValue(undefined),
    args: {
      objects: {
        inputType: 'selection',
        validation: undefined as
          | ((props: { data: unknown }) => Promise<boolean | string>)
          | undefined,
      },
    },
    machineActor: modelActor,
  }
  const commandContext = {
    commands: [command],
  }
  commandSnapshot.mockImplementation(() => ({
    matches: (state: string) => state === 'Closed',
    context: commandContext,
  }))
  const emitModel = (state: string) => {
    modelState = state
    for (const next of modelListeners) next(modelActor.getSnapshot())
    if (state === 'idle') completeRun?.()
  }
  runCommand.mockImplementation(() => {
    emitModel('Applying appearance')
    return new Promise((resolve) => {
      completeRun = () =>
        resolve(
          kclManager.code === 'original KCL'
            ? new Error('The command did not change the model.')
            : kclManager.code !== kclManager.lastSuccessfulCode
              ? new Error(
                  'The code changed, but the model did not finish executing.'
                )
              : undefined
        )
    })
  })
  filterDialogSelection.mockReturnValue(selection)
  initializeArguments.mockImplementation(async (context) =>
    Promise.resolve(context.argumentsToSubmit)
  )
  resolveArguments.mockImplementation(async (_context, values) =>
    Promise.resolve(values)
  )
  return { selection, emitModel, command }
}

describe('local modeling application', () => {
  test('recolors the same solid by editing its latest color feature', async () => {
    const { emitModel, command } = prepareAppearance()
    const selection = selectedBody('body-1')
    filterDialogSelection.mockReturnValue(selection)
    kclManager.operations = [
      appearanceOperation(['body-1']),
      appearanceOperation(['body-1'], [], 5),
    ]

    const application = applyLocalModelingSuggestion(
      {
        command: 'Appearance',
        argument: 'color',
        expression: '#0000FF',
        scope: 'selected',
      },
      selection,
      undefined,
      () => undefined
    )
    await vi.waitFor(() =>
      expect(runCommand).toHaveBeenCalledWith(command, {
        objects: selection,
        color: '#0000FF',
        nodeToEdit: [
          ['body', ''],
          [5, 'index'],
          ['expression', 'ExpressionStatement'],
        ],
      })
    )
    kclManager.code = 'appearance: blue'
    kclManager.lastSuccessfulCode = kclManager.code
    emitModel('idle')
    expect(await application).toEqual({ status: 'submitted' })
    expect(sendCommand).not.toHaveBeenCalled()
  })

  test.each([
    ['a different solid', [appearanceOperation(['body-2'])]],
    ['a shared color feature', [appearanceOperation(['body-1', 'body-2'])]],
    ['a material feature', [appearanceOperation(['body-1'], ['metalness'])]],
    [
      'a later overlapping color feature',
      [
        appearanceOperation(['body-1']),
        appearanceOperation(['body-1', 'body-2']),
      ],
    ],
  ])('adds a new appearance after %s', async (_case, operations) => {
    const { emitModel, command } = prepareAppearance()
    const selection = selectedBody('body-1')
    filterDialogSelection.mockReturnValue(selection)
    kclManager.operations = operations
    const application = applyLocalModelingSuggestion(
      {
        command: 'Appearance',
        argument: 'color',
        expression: '#0000FF',
        scope: 'selected',
      },
      selection,
      undefined,
      () => undefined
    )
    await vi.waitFor(() =>
      expect(runCommand).toHaveBeenCalledWith(command, {
        objects: selection,
        color: '#0000FF',
      })
    )
    kclManager.code = 'appearance: blue'
    kclManager.lastSuccessfulCode = kclManager.code
    emitModel('idle')
    expect(await application).toEqual({ status: 'submitted' })
  })

  test('colors every visible solid when the model is the target and nothing is selected', async () => {
    const { emitModel, command } = prepareAppearance()
    const body = (id: string) => ({
      type: 'sweep',
      id,
      codeRef: { range: [0, 10, 0], pathToNode: [] },
    })
    getBodiesFromArtifactGraph.mockReturnValue(
      new Map([
        ['body-1', body('body-1')],
        ['body-2', body('body-2')],
        ['hidden-body', body('hidden-body')],
      ])
    )
    indexHideOperations.mockReturnValue(new Map([['hidden-body', {}]]))
    getCodeRefsByArtifactId.mockReturnValue([
      { range: [0, 10, 0], pathToNode: [] },
    ])
    filterDialogSelection.mockImplementation((value) => value)
    const application = applyLocalModelingSuggestion(
      {
        command: 'Appearance',
        argument: 'color',
        expression: '#0000FF',
        scope: 'model',
      },
      { graphSelections: [], otherSelections: [] },
      undefined,
      () => undefined
    )
    await vi.waitFor(() =>
      expect(runCommand).toHaveBeenCalledWith(command, {
        objects: {
          graphSelections: [
            expect.objectContaining({
              artifact: expect.objectContaining({ id: 'body-1' }),
            }),
            expect.objectContaining({
              artifact: expect.objectContaining({ id: 'body-2' }),
            }),
          ],
          otherSelections: [],
        },
        color: '#0000FF',
      })
    )
    kclManager.code = 'appearance: blue'
    kclManager.lastSuccessfulCode = kclManager.code
    emitModel('idle')
    expect(await application).toEqual({ status: 'submitted' })
  })

  test('asks for selection when no visible model body can be resolved', async () => {
    prepareAppearance()
    getBodiesFromArtifactGraph.mockReturnValue(new Map())
    const result = await applyLocalModelingSuggestion(
      {
        command: 'Appearance',
        argument: 'color',
        expression: '#0000FF',
        scope: 'model',
      },
      { graphSelections: [], otherSelections: [] },
      undefined,
      () => undefined
    )
    expect(result.status).toBe('needs-selection')
    expect(runCommand).not.toHaveBeenCalled()
  })

  test('waits for Appearance to change and execute the selected solid', async () => {
    const { selection, emitModel, command } = prepareAppearance()
    const application = applyLocalModelingSuggestion(
      {
        command: 'Appearance',
        argument: 'color',
        expression: '#0000FF',
        scope: 'selected',
      },
      selection,
      undefined,
      () => undefined
    )
    await vi.waitFor(() =>
      expect(runCommand).toHaveBeenCalledWith(command, {
        objects: selection,
        color: '#0000FF',
      })
    )
    let settled = false
    void application.then(() => {
      settled = true
    })
    await Promise.resolve()
    expect(settled).toBe(false)
    await Promise.resolve()
    expect(settled).toBe(false)
    kclManager.code = 'appearance: blue'
    kclManager.lastSuccessfulCode = kclManager.code
    emitModel('idle')
    expect(await application).toEqual({ status: 'submitted' })
  })

  test('reports validation failure instead of claiming the command ran', async () => {
    const { selection, command } = prepareAppearance()
    command.reviewValidation.mockResolvedValue(
      new Error('The color could not be applied.')
    )
    const result = await applyLocalModelingSuggestion(
      {
        command: 'Appearance',
        argument: 'color',
        expression: '#0000FF',
        scope: 'selected',
      },
      selection,
      undefined,
      () => undefined
    )
    expect(result).toEqual({
      status: 'unavailable',
      reason: 'The color could not be applied.',
    })
    expect(runCommand).not.toHaveBeenCalled()
    expect(sendCommand).not.toHaveBeenCalled()
    expect(kclManager.code).toBe('original KCL')
  })

  test('checks the native selection validator before dispatch', async () => {
    const { selection, command } = prepareAppearance()
    const validate = vi.fn().mockResolvedValue('Select one valid body.')
    command.args.objects.validation = validate

    const result = await applyLocalModelingSuggestion(
      {
        command: 'Appearance',
        argument: 'color',
        expression: '#0000FF',
        scope: 'selected',
      },
      selection,
      undefined,
      () => undefined
    )

    expect(result).toEqual({
      status: 'unavailable',
      reason: 'Select one valid body.',
    })
    expect(validate).toHaveBeenCalledWith(
      expect.objectContaining({ data: selection })
    )
    expect(command.reviewValidation).not.toHaveBeenCalled()
    expect(runCommand).not.toHaveBeenCalled()
  })

  test('does not dispatch when the model changes during review', async () => {
    const { selection, command } = prepareAppearance()
    command.reviewValidation.mockImplementation(async () => {
      kclManager.code = 'changed while validating'
    })

    const result = await applyLocalModelingSuggestion(
      {
        command: 'Appearance',
        argument: 'color',
        expression: '#0000FF',
        scope: 'selected',
      },
      selection,
      undefined,
      () => (kclManager.code === 'original KCL' ? undefined : 'code')
    )

    expect(result).toEqual({
      status: 'unavailable',
      reason:
        'The model changed while this request was running. Send it again.',
    })
    expect(runCommand).not.toHaveBeenCalled()
  })

  test('reports a modeling failure after command validation succeeds', async () => {
    const { selection, emitModel } = prepareAppearance()
    const application = applyLocalModelingSuggestion(
      {
        command: 'Appearance',
        argument: 'color',
        expression: '#0000FF',
        scope: 'selected',
      },
      selection,
      undefined,
      () => undefined
    )
    await vi.waitFor(() => expect(runCommand).toHaveBeenCalledOnce())
    emitModel('idle')
    expect(await application).toEqual({
      status: 'unavailable',
      reason: 'The command did not change the model.',
    })
  })

  test('does not claim success when changed KCL did not execute', async () => {
    const { selection, emitModel } = prepareAppearance()
    const application = applyLocalModelingSuggestion(
      {
        command: 'Appearance',
        argument: 'color',
        expression: '#0000FF',
        scope: 'selected',
      },
      selection,
      undefined,
      () => undefined
    )
    await vi.waitFor(() => expect(runCommand).toHaveBeenCalledOnce())
    kclManager.code = 'appearance: blue'
    emitModel('idle')
    expect(await application).toEqual({
      status: 'unavailable',
      reason: 'The code changed, but the model did not finish executing.',
    })
  })

  test('does not touch the command system after the model or selection changes', async () => {
    const result = await applyLocalModelingSuggestion(
      {
        command: 'Fillet',
        argument: 'radius',
        expression: '2mm',
        scope: 'selected',
      },
      {
        graphSelections: [{ engineEntityId: 'old-edge' }],
        otherSelections: [],
      },
      undefined,
      () => 'selection'
    )

    expect(result).toEqual({
      status: 'unavailable',
      reason:
        'The selection changed while this request was running. Send it again.',
    })
    expect(commandSnapshot).not.toHaveBeenCalled()
    expect(sendCommand).not.toHaveBeenCalled()
  })

  test('does not touch the command system after the active file changes', async () => {
    const result = await applyLocalModelingSuggestion(
      {
        command: 'Fillet',
        argument: 'radius',
        expression: '2mm',
        scope: 'selected',
      },
      {
        graphSelections: [{ engineEntityId: 'old-edge' }],
        otherSelections: [],
      },
      undefined,
      () => 'file'
    )

    expect(result).toEqual({
      status: 'unavailable',
      reason:
        'The active file changed while this request was running. Send it again.',
    })
    expect(commandSnapshot).not.toHaveBeenCalled()
    expect(sendCommand).not.toHaveBeenCalled()
  })
})
