import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { Operation } from '@rust/kcl-lib/bindings/Operation'
import { deferOperation } from '@src/lib/commands/operation'
import type { ModelingDocument } from '@src/lib/kcl/modeling/document'
import type { Selections } from '@src/machines/modelingSharedTypes'

const commandSnapshot = vi.hoisted(() => vi.fn())
const sendCommand = vi.hoisted(() => vi.fn())
const operationCall = vi.hoisted(() => vi.fn())
const filterDialogSelection = vi.hoisted(() => vi.fn())
const initializeArguments = vi.hoisted(() => vi.fn())
const resolveArguments = vi.hoisted(() => vi.fn())
const getBodiesFromArtifactGraph = vi.hoisted(() => vi.fn())
const getCodeRefsByArtifactId = vi.hoisted(() => vi.fn())
const indexHideOperations = vi.hoisted(() => vi.fn())
const enterEditFlow = vi.hoisted(() => vi.fn())
const stringToKclExpression = vi.hoisted(() => vi.fn())
const executeMock = vi.hoisted(() => vi.fn())
const getVariableExprsFromSelection = vi.hoisted(() => vi.fn())
const getVariableNameFromNodePath = vi.hoisted(() => vi.fn())
const jsAppSettings = vi.hoisted(() => vi.fn(() => ({})))
const kclManager = vi.hoisted(() => ({
  ast: {},
  artifactGraph: {},
  rustContext: {
    executeMock,
    settingsActor: {},
    wasmInstancePromise: Promise.resolve({}),
  },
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
vi.mock('@src/lang/queryAst', () => ({
  getVariableExprsFromSelection,
  getVariableNameFromNodePath,
}))

vi.mock('@src/lib/operations', () => ({ indexHideOperations, enterEditFlow }))
vi.mock('@src/lib/kclHelpers', () => ({ stringToKclExpression }))
vi.mock('@src/lib/settings/settingsUtils', () => ({ jsAppSettings }))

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
    project: { executingEditor: { peek: () => kclManager } },
  },
}))

import { applyLocalModelingSuggestion } from '@src/lib/localModeling/apply'

beforeEach(() => {
  commandSnapshot.mockReset()
  sendCommand.mockReset()
  operationCall.mockReset()
  filterDialogSelection.mockReset()
  initializeArguments.mockReset()
  resolveArguments.mockReset()
  getBodiesFromArtifactGraph.mockReset()
  getCodeRefsByArtifactId.mockReset()
  indexHideOperations.mockReset().mockReturnValue(new Map())
  enterEditFlow.mockReset()
  stringToKclExpression.mockReset()
  executeMock.mockReset()
  getVariableExprsFromSelection.mockReset().mockReturnValue({ exprs: [] })
  getVariableNameFromNodePath.mockReset()
  kclManager.code = 'original KCL'
  kclManager.lastSuccessfulCode = 'original KCL'
  kclManager.operations = []
  kclManager.lastSuccessfulOperations.map = {}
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

function prepareModelingCommand(name: string, selectionArgument = 'objects') {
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
      _nodes: [{ ownEvents: [name] }],
      can: (event: { type: string }) => event.type === name,
      context: { kclManager },
    }),
    subscribe: (observer: { next: (snapshot: unknown) => void }) => {
      modelListeners.add(observer.next)
      return { unsubscribe: () => modelListeners.delete(observer.next) }
    },
  }
  const command = {
    name,
    groupId: 'modeling',
    useModelingDialog: true,
    needsReview: true,
    reviewValidation: vi.fn().mockResolvedValue(undefined),
    args: {
      [selectionArgument]: {
        inputType: 'selection',
        validation: undefined as
          | ((props: { data: unknown }) => Promise<boolean | string>)
          | undefined,
      },
    },
    machineActor: modelActor,
    operation: deferOperation(operationCall),
  }
  commandSnapshot.mockImplementation(() => ({
    matches: (state: string) => state === 'Closed',
    context: { commands: [command] },
  }))
  const emitModel = (state: string) => {
    modelState = state
    for (const next of modelListeners) next(modelActor.getSnapshot())
    if (state === 'idle') completeRun?.()
  }
  operationCall.mockImplementation(() => {
    emitModel(`Applying ${name.toLowerCase()}`)
    return new Promise((resolve) => {
      completeRun = () =>
        resolve(
          kclManager.code === 'original KCL'
            ? new Error('The command did not change the model.')
            : kclManager.code !== kclManager.lastSuccessfulCode
              ? new Error(
                  'The code changed, but the model did not finish executing.'
                )
              : {
                  kind: 'modeling-edit',
                  command: name,
                  file: kclManager.path,
                  commit: 'changed',
                  scene: 'succeeded',
                }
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

const prepareAppearance = () => prepareModelingCommand('Appearance')

describe('local modeling application', () => {
  test.each([
    ['Chamfer', 'selection', 'length', '2mm'],
    ['Offset plane', 'plane', 'offset', '-10mm'],
    ['Translate', 'objects', 'x', '5mm'],
    ['Rotate', 'objects', 'angle', '30deg'],
    ['Scale', 'objects', 'factor', '1.2'],
  ] as const)(
    'submits the selected %s command with its native argument',
    async (command, selectionArgument, argument, expression) => {
      const { selection, emitModel } = prepareModelingCommand(
        command,
        selectionArgument
      )
      const application = applyLocalModelingSuggestion(
        {
          command,
          argument,
          expression,
          scope: 'selected',
          ...(command === 'Rotate' ? { axis: 'Z' as const } : {}),
        },
        selection,
        undefined,
        () => undefined
      )
      await vi.waitFor(() =>
        expect(operationCall).toHaveBeenCalledWith({
          [selectionArgument]: selection,
          [argument]: expression,
          ...(command === 'Rotate' ? { axis: 'Z' } : {}),
        })
      )
      expect(sendCommand).not.toHaveBeenCalled()

      kclManager.code = `${command} applied`
      kclManager.lastSuccessfulCode = kclManager.code
      emitModel('idle')
      expect(await application).toMatchObject({ status: 'applied' })
    }
  )

  test('does not report success without a native modeling receipt', async () => {
    const { selection } = prepareModelingCommand('Translate')
    operationCall.mockResolvedValue(undefined)

    const result = await applyLocalModelingSuggestion(
      {
        command: 'Translate',
        argument: 'x',
        expression: '5mm',
        scope: 'selected',
      },
      selection,
      undefined,
      () => undefined
    )

    expect(result).toEqual({
      status: 'unavailable',
      reason: 'The command did not confirm a completed model update.',
    })
  })

  test('passes cancellation into the native modeling command', async () => {
    const { selection, emitModel } = prepareModelingCommand('Translate')
    const controller = new AbortController()
    const application = applyLocalModelingSuggestion(
      {
        command: 'Translate',
        argument: 'x',
        expression: '5mm',
        scope: 'selected',
      },
      selection,
      controller.signal,
      () => undefined
    )
    await vi.waitFor(() =>
      expect(operationCall).toHaveBeenCalledWith(expect.any(Object), {
        signal: controller.signal,
      })
    )
    kclManager.code = 'Translate applied'
    kclManager.lastSuccessfulCode = kclManager.code
    emitModel('idle')
    expect(await application).toMatchObject({ status: 'applied' })
  })

  test('rejects a receipt for a different command', async () => {
    const { selection } = prepareModelingCommand('Translate')
    operationCall.mockResolvedValue({
      kind: 'modeling-edit',
      command: 'Rotate',
      file: 'main.kcl',
      commit: 'changed',
      scene: 'succeeded',
    })

    const result = await applyLocalModelingSuggestion(
      {
        command: 'Translate',
        argument: 'x',
        expression: '5mm',
        scope: 'selected',
      },
      selection,
      undefined,
      () => undefined
    )

    expect(result).toMatchObject({ status: 'unavailable' })
  })

  test('uses the command belonging to the active Modeling document', async () => {
    const { command, selection, emitModel } = prepareModelingCommand(
      'Translate',
      'objects'
    )
    const wrongOperation = vi.fn()
    commandSnapshot.mockImplementation(() => ({
      matches: (state: string) => state === 'Closed',
      context: {
        commands: [{ ...command, operation: deferOperation(wrongOperation) }],
      },
    }))
    const getModelingCommand = vi.fn(() => command)
    const document = {
      getModelingCommand,
      editor: { path: kclManager.path, code: kclManager.code },
      signal: new AbortController().signal,
    } as unknown as ModelingDocument
    const application = applyLocalModelingSuggestion(
      {
        command: 'Translate',
        argument: 'x',
        expression: '5mm',
        scope: 'selected',
      },
      selection,
      undefined,
      () => undefined,
      () => document
    )
    await vi.waitFor(() => expect(operationCall).toHaveBeenCalledOnce())
    expect(getModelingCommand).toHaveBeenCalledWith('Translate')
    expect(wrongOperation).not.toHaveBeenCalled()
    kclManager.code = 'Translate applied'
    kclManager.lastSuccessfulCode = kclManager.code
    emitModel('idle')
    expect(await application).toMatchObject({ status: 'applied' })
  })

  test('rejects a command after its Modeling document closes', async () => {
    const { command, selection } = prepareModelingCommand(
      'Translate',
      'objects'
    )
    const owner = new AbortController()
    owner.abort()
    const document = {
      getModelingCommand: () => command,
      editor: { path: kclManager.path, code: kclManager.code },
      signal: owner.signal,
    } as unknown as ModelingDocument
    expect(
      await applyLocalModelingSuggestion(
        {
          command: 'Translate',
          argument: 'x',
          expression: '5mm',
          scope: 'selected',
        },
        selection,
        undefined,
        () => undefined,
        () => document
      )
    ).toEqual({
      status: 'unavailable',
      reason:
        'The active model changed while this request was running. Send it again.',
    })
    expect(operationCall).not.toHaveBeenCalled()
  })

  test.each([
    ['opacity', '40'],
    ['color', '#0000FF'],
  ] as const)(
    'changes %s while preserving an existing material appearance',
    async (argument, expression) => {
      const { emitModel } = prepareAppearance()
      const selection = selectedBody('body-1')
      filterDialogSelection.mockReturnValue(selection)
      kclManager.code = 'appearance(block, color = "#00FF00")'
      kclManager.lastSuccessfulCode = kclManager.code
      kclManager.operations = [appearanceOperation(['body-1'], ['roughness'])]
      enterEditFlow.mockResolvedValue({
        type: 'Find and select command',
        data: {
          name: 'Appearance',
          groupId: 'modeling',
          argDefaultValues: {
            objects: selection,
            color: '#00FF00',
            roughness: '25',
            nodeToEdit: [['body', '']],
          },
        },
      })
      const application = applyLocalModelingSuggestion(
        {
          command: 'Appearance',
          argument,
          expression,
          scope: 'selected',
        },
        selection,
        undefined,
        () => undefined
      )
      await vi.waitFor(() =>
        expect(operationCall).toHaveBeenCalledWith({
          objects: selection,
          color: argument === 'color' ? expression : '#00FF00',
          roughness: '25',
          ...(argument === 'opacity' ? { opacity: expression } : {}),
          nodeToEdit: [['body', '']],
        })
      )

      kclManager.code = `appearance ${argument} ${expression}`
      kclManager.lastSuccessfulCode = kclManager.code
      emitModel('idle')
      expect(await application).toMatchObject({ status: 'applied' })
    }
  )

  test('moves the only visible body without a selection', async () => {
    const { emitModel } = prepareModelingCommand('Translate')
    const body = {
      type: 'sweep',
      id: 'body-1',
      codeRef: { range: [0, 10, 0], pathToNode: [] },
    }
    getBodiesFromArtifactGraph.mockReturnValue(new Map([['body-1', body]]))
    getCodeRefsByArtifactId.mockReturnValue([
      { range: [0, 10, 0], pathToNode: [] },
    ])
    filterDialogSelection.mockImplementation((value) => value)
    const application = applyLocalModelingSuggestion(
      {
        command: 'Translate',
        argument: 'x',
        expression: '5mm',
        scope: 'selected',
      },
      { graphSelections: [], otherSelections: [] },
      undefined,
      () => undefined
    )
    await vi.waitFor(() =>
      expect(operationCall).toHaveBeenCalledWith({
        objects: expect.objectContaining({
          graphSelections: [expect.objectContaining({ artifact: body })],
        }),
        x: '5mm',
      })
    )

    kclManager.code = 'Translate applied'
    kclManager.lastSuccessfulCode = kclManager.code
    emitModel('idle')
    expect(await application).toMatchObject({ status: 'applied' })
  })

  test('asks which body to move when more than one is visible', async () => {
    prepareModelingCommand('Translate')
    const body = (id: string) => ({
      type: 'sweep',
      id,
      codeRef: { range: [0, 10, 0], pathToNode: [] },
    })
    getBodiesFromArtifactGraph.mockReturnValue(
      new Map([
        ['body-1', body('body-1')],
        ['body-2', body('body-2')],
      ])
    )
    const result = await applyLocalModelingSuggestion(
      {
        command: 'Translate',
        argument: 'x',
        expression: '5mm',
        scope: 'selected',
      },
      { graphSelections: [], otherSelections: [] },
      undefined,
      () => undefined
    )
    expect(result).toEqual({
      status: 'needs-selection',
      reason: 'Select a face or edge on the body to use, then retry.',
    })
    expect(operationCall).not.toHaveBeenCalled()
  })

  test('edits one named numeric parameter through its existing code command', async () => {
    const commit = Promise.withResolvers<undefined>()
    const abort = new AbortController()
    const onSubmit = vi.fn(async () => {
      await commit.promise
      kclManager.code = 'blockHeight = 25mm'
      kclManager.lastSuccessfulCode = kclManager.code
    })
    commandSnapshot.mockReturnValue({
      matches: (state: string) => state === 'Closed',
      context: {
        commands: [
          {
            groupId: 'code',
            name: 'parameter.edit',
            operation: deferOperation(onSubmit),
          },
        ],
      },
    })
    kclManager.operations = [
      {
        type: 'VariableDeclaration',
        name: 'blockHeight',
        value: { type: 'Number' },
        nodePath: {
          steps: [
            { type: 'ProgramBodyItem', index: 0 },
            { type: 'VariableDeclaration' },
          ],
        },
      } as unknown as Operation,
    ]
    stringToKclExpression.mockResolvedValue({
      valueAst: { type: 'Literal', value: 25 },
      valueCalculated: '25mm',
      valueText: '25mm',
    })
    const applied = applyLocalModelingSuggestion(
      {
        command: 'parameter.edit',
        argument: 'value',
        expression: '25mm',
        scope: 'named',
        targetName: 'blockHeight',
      },
      { graphSelections: [], otherSelections: [] },
      abort.signal,
      () => undefined
    )
    await vi.waitFor(() => expect(onSubmit).toHaveBeenCalledOnce())
    const finished = vi.fn()
    void applied.then(finished)
    expect(finished).not.toHaveBeenCalled()
    commit.resolve(undefined)
    expect(await applied).toMatchObject({ status: 'applied' })
    expect(onSubmit).toHaveBeenCalledWith(
      {
        nodeToEdit: expect.any(Array),
        value: expect.objectContaining({ valueText: '25mm' }),
      },
      { signal: abort.signal }
    )
  })

  test('uses the active Design Workspace document to edit a named parameter', async () => {
    const editNumericParameter = vi.fn().mockResolvedValue({
      kind: 'modeling-edit',
      command: 'parameter.edit',
      file: 'main.kcl',
      commit: 'changed',
      scene: 'succeeded',
    })
    const currentDocument = () =>
      ({
        editNumericParameter,
        editor: { path: 'main.kcl' },
      }) as unknown as ModelingDocument
    const result = await applyLocalModelingSuggestion(
      {
        command: 'parameter.edit',
        argument: 'value',
        expression: '20mm',
        scope: 'named',
        targetName: 'blockHeight',
      },
      { graphSelections: [], otherSelections: [] },
      undefined,
      () => undefined,
      currentDocument
    )
    expect(result).toEqual({
      status: 'applied',
      receipt: {
        kind: 'modeling-edit',
        command: 'parameter.edit',
        file: 'main.kcl',
        commit: 'changed',
        scene: 'succeeded',
      },
    })
    expect(editNumericParameter).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'blockHeight',
        expression: '20mm',
        beforeApply: expect.any(Function),
      })
    )
    expect(commandSnapshot).not.toHaveBeenCalled()
  })

  test('does not report a parameter edit without its KCL receipt', async () => {
    const editNumericParameter = vi.fn().mockResolvedValue(undefined)
    const currentDocument = () =>
      ({
        editNumericParameter,
        editor: { path: 'main.kcl' },
      }) as unknown as ModelingDocument
    const result = await applyLocalModelingSuggestion(
      {
        command: 'parameter.edit',
        argument: 'value',
        expression: '20mm',
        scope: 'named',
        targetName: 'blockHeight',
      },
      { graphSelections: [], otherSelections: [] },
      undefined,
      () => undefined,
      currentDocument
    )
    expect(result.status).toBe('unavailable')
  })

  test('recolors the same solid by editing its latest color feature', async () => {
    const { emitModel } = prepareAppearance()
    const selection = selectedBody('body-1')
    filterDialogSelection.mockReturnValue(selection)
    kclManager.code = 'appearance(block, color = "#FFFFFF")'
    kclManager.lastSuccessfulCode = kclManager.code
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
      expect(operationCall).toHaveBeenCalledWith({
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
    expect(await application).toMatchObject({ status: 'applied' })
  })

  test('recovers the latest color feature instead of adding another call', async () => {
    const { emitModel } = prepareAppearance()
    const selection = selectedBody('body-1')
    filterDialogSelection.mockReturnValue(selection)
    kclManager.code =
      'appearance(block, color = "#00FF00")\nappearance(block, color = "#FFFFFF")'
    kclManager.lastSuccessfulCode = kclManager.code
    executeMock.mockResolvedValue({
      operations: {
        map: {
          0: [
            appearanceOperation(['body-1'], [], 6),
            appearanceOperation(['body-1'], [], 7),
          ],
        },
      },
      filenames: {},
    })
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
      expect(operationCall).toHaveBeenCalledWith({
        objects: selection,
        color: '#0000FF',
        nodeToEdit: [
          ['body', ''],
          [7, 'index'],
          ['expression', 'ExpressionStatement'],
        ],
      })
    )

    kclManager.code += '\n// applied'
    kclManager.lastSuccessfulCode = kclManager.code
    emitModel('idle')
    expect(await application).toMatchObject({ status: 'applied' })
  })

  test('adds a new appearance after one on a different solid', async () => {
    const { emitModel } = prepareAppearance()
    const selection = selectedBody('body-1')
    filterDialogSelection.mockReturnValue(selection)
    kclManager.code = 'appearance(other, color = "#FFFFFF")'
    kclManager.lastSuccessfulCode = kclManager.code
    kclManager.operations = [appearanceOperation(['body-2'])]
    executeMock.mockResolvedValue({
      operations: { map: { 0: kclManager.operations } },
      filenames: {},
    })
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
      expect(operationCall).toHaveBeenCalledWith({
        objects: selection,
        color: '#0000FF',
      })
    )
    kclManager.code += '\n// applied'
    kclManager.lastSuccessfulCode = kclManager.code
    emitModel('idle')
    expect(await application).toMatchObject({ status: 'applied' })
  })

  test('sets opacity on a plain solid when another solid has an Appearance', async () => {
    const { emitModel } = prepareAppearance()
    const selection = selectedBody('body-1')
    filterDialogSelection.mockReturnValue(selection)
    kclManager.code = 'appearance(other, color = "#FFFFFF")'
    kclManager.lastSuccessfulCode = kclManager.code
    kclManager.operations = [appearanceOperation(['body-2'])]
    executeMock.mockResolvedValue({
      operations: { map: { 0: kclManager.operations } },
      filenames: {},
    })
    const application = applyLocalModelingSuggestion(
      {
        command: 'Appearance',
        argument: 'opacity',
        expression: '40',
        scope: 'selected',
      },
      selection,
      undefined,
      () => undefined
    )
    await vi.waitFor(() =>
      expect(operationCall).toHaveBeenCalledWith({
        objects: selection,
        color: '#E6E6E6',
        opacity: '40',
      })
    )

    kclManager.code += '\n// applied'
    kclManager.lastSuccessfulCode = kclManager.code
    emitModel('idle')
    expect(await application).toMatchObject({ status: 'applied' })
  })

  test.each([
    ['a shared color feature', [appearanceOperation(['body-1', 'body-2'])]],
    [
      'a later overlapping color feature',
      [
        appearanceOperation(['body-1']),
        appearanceOperation(['body-1', 'body-2']),
      ],
    ],
  ])('does not recolor over %s', async (_case, operations) => {
    prepareAppearance()
    const selection = selectedBody('body-1')
    filterDialogSelection.mockReturnValue(selection)
    kclManager.code = 'appearance(block, color = "#FFFFFF")'
    kclManager.lastSuccessfulCode = kclManager.code
    kclManager.operations = operations
    executeMock.mockResolvedValue({
      operations: { map: { 0: operations } },
      filenames: {},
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
      () => undefined
    )
    expect(result.status).toBe('unavailable')
    expect(operationCall).not.toHaveBeenCalled()
  })

  test('does not add a second color feature when Appearance metadata is missing', async () => {
    prepareAppearance()
    const selection = selectedBody('body-1')
    filterDialogSelection.mockReturnValue(selection)
    kclManager.code = 'appearance(block, color = "#00FF00")'
    kclManager.lastSuccessfulCode = kclManager.code
    executeMock.mockResolvedValue({
      operations: { map: { 0: [] } },
      filenames: {},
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
      () => undefined
    )

    expect(result.status).toBe('unavailable')
    expect(operationCall).not.toHaveBeenCalled()
  })

  test('colors every visible solid when the model is the target and nothing is selected', async () => {
    const { emitModel } = prepareAppearance()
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
      expect(operationCall).toHaveBeenCalledWith({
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
    expect(await application).toMatchObject({ status: 'applied' })
  })

  test('asks for a target when an implicit color request has multiple visible bodies', async () => {
    prepareAppearance()
    const body = (id: string) => ({
      type: 'sweep',
      id,
      codeRef: { range: [0, 10, 0], pathToNode: [] },
    })
    getBodiesFromArtifactGraph.mockReturnValue(
      new Map([
        ['body-1', body('body-1')],
        ['body-2', body('body-2')],
      ])
    )

    const result = await applyLocalModelingSuggestion(
      {
        command: 'Appearance',
        argument: 'color',
        expression: '#0000FF',
        scope: 'selected',
      },
      { graphSelections: [], otherSelections: [] },
      undefined,
      () => undefined
    )

    expect(result).toMatchObject({ status: 'needs-selection' })
    expect(operationCall).not.toHaveBeenCalled()
  })

  test('edits opacity from the last successful appearance when live operations are missing', async () => {
    const { emitModel } = prepareAppearance()
    const body = {
      type: 'sweep',
      id: 'body-1',
      codeRef: { range: [0, 10, 0], pathToNode: [] },
    }
    getBodiesFromArtifactGraph.mockReturnValue(new Map([['body-1', body]]))
    getCodeRefsByArtifactId.mockReturnValue([
      { range: [0, 10, 0], pathToNode: [] },
    ])
    filterDialogSelection.mockImplementation((value) => value)
    kclManager.code = 'appearance(block, color = "#FFFFFF")'
    kclManager.lastSuccessfulCode = kclManager.code
    kclManager.lastSuccessfulOperations.map = {
      0: [appearanceOperation(['body-1'])],
    }
    enterEditFlow.mockResolvedValue({
      type: 'Find and select command',
      data: {
        name: 'Appearance',
        groupId: 'modeling',
        argDefaultValues: {
          color: '#FFFFFF',
          nodeToEdit: [['body', '']],
        },
      },
    })
    const application = applyLocalModelingSuggestion(
      {
        command: 'Appearance',
        argument: 'opacity',
        expression: '40',
        scope: 'selected',
      },
      { graphSelections: [], otherSelections: [] },
      undefined,
      () => undefined
    )
    await vi.waitFor(() =>
      expect(operationCall).toHaveBeenCalledWith({
        objects: expect.objectContaining({
          graphSelections: [
            expect.objectContaining({
              artifact: expect.objectContaining({ id: 'body-1' }),
            }),
          ],
        }),
        color: '#FFFFFF',
        opacity: '40',
        nodeToEdit: [['body', '']],
      })
    )

    kclManager.code = 'appearance opacity 40'
    kclManager.lastSuccessfulCode = kclManager.code
    emitModel('idle')
    expect(await application).toMatchObject({ status: 'applied' })
  })

  test('recovers the latest Appearance operation when execution metadata is missing', async () => {
    const { emitModel } = prepareAppearance()
    const body = {
      type: 'sweep',
      id: 'body-1',
      codeRef: { range: [0, 10, 0], pathToNode: [] },
    }
    getBodiesFromArtifactGraph.mockReturnValue(new Map([['body-1', body]]))
    getCodeRefsByArtifactId.mockReturnValue([
      { range: [0, 10, 0], pathToNode: [] },
    ])
    filterDialogSelection.mockImplementation((value) => value)
    kclManager.code =
      'block = extrude(profile, length = 12mm) |> appearance(color = "#bfbfbf", opacity = 40)\nappearance(block, color = "#00FF00")\nappearance(block, color = "#FFFFFF")'
    kclManager.lastSuccessfulCode = kclManager.code
    const latest = appearanceOperation(['body-1'], [], 7)
    executeMock.mockResolvedValue({
      operations: {
        map: {
          0: [
            appearanceOperation(['body-1'], ['opacity'], 4),
            appearanceOperation(['body-1'], [], 6),
            latest,
          ],
        },
      },
      filenames: {},
    })
    enterEditFlow.mockResolvedValue({
      type: 'Find and select command',
      data: {
        name: 'Appearance',
        groupId: 'modeling',
        argDefaultValues: {
          color: '#FFFFFF',
          nodeToEdit: [
            ['body', ''],
            [7, 'index'],
          ],
        },
      },
    })

    const application = applyLocalModelingSuggestion(
      {
        command: 'Appearance',
        argument: 'opacity',
        expression: '40',
        scope: 'model',
      },
      { graphSelections: [], otherSelections: [] },
      undefined,
      () => undefined
    )
    await vi.waitFor(() =>
      expect(operationCall).toHaveBeenCalledWith({
        objects: expect.objectContaining({
          graphSelections: [expect.objectContaining({ artifact: body })],
        }),
        color: '#FFFFFF',
        opacity: '40',
        nodeToEdit: [
          ['body', ''],
          [7, 'index'],
        ],
      })
    )
    expect(enterEditFlow).toHaveBeenCalledWith(
      expect.objectContaining({ operation: latest })
    )
    expect(executeMock).toHaveBeenCalledWith(
      kclManager.ast,
      {},
      'main.kcl',
      false
    )

    kclManager.code += '\n// applied'
    kclManager.lastSuccessfulCode = kclManager.code
    emitModel('idle')
    expect(await application).toMatchObject({ status: 'applied' })
  })

  test('edits the existing Appearance when mock execution changes artifact ids', async () => {
    const { emitModel } = prepareAppearance()
    const body = {
      type: 'sweep',
      id: 'body-1',
      codeRef: { range: [0, 10, 0], pathToNode: [['body', '']] },
    }
    getBodiesFromArtifactGraph.mockReturnValue(new Map([['body-1', body]]))
    getCodeRefsByArtifactId.mockReturnValue([body.codeRef])
    filterDialogSelection.mockImplementation((value) => value)
    kclManager.code =
      'block = extrude(profile, length = 12mm)\nappearance(block, color = "#E6E6E6", roughness = 60)'
    kclManager.lastSuccessfulCode = kclManager.code
    kclManager.operations = [appearanceOperation(['body-1', 'stale-body'])]
    const recovered = appearanceOperation(['mock-body'], ['roughness'])
    if (recovered.type !== 'StdLibCall' || !recovered.unlabeledArg)
      throw new Error('Expected an Appearance operation')
    const targetStart = kclManager.code.lastIndexOf('block')
    recovered.unlabeledArg.sourceRange = [targetStart, targetStart + 5, 0]
    executeMock.mockResolvedValue({
      operations: { map: { 0: [recovered] } },
      filenames: {},
    })
    getVariableNameFromNodePath.mockReturnValue('block')
    enterEditFlow.mockResolvedValue({
      type: 'Find and select command',
      data: {
        name: 'Appearance',
        groupId: 'modeling',
        argDefaultValues: {
          color: '#E6E6E6',
          roughness: '60',
          nodeToEdit: [['appearance', '']],
        },
      },
    })

    const application = applyLocalModelingSuggestion(
      {
        command: 'Appearance',
        argument: 'opacity',
        expression: '40',
        scope: 'selected',
      },
      { graphSelections: [], otherSelections: [] },
      undefined,
      () => undefined
    )
    await vi.waitFor(() =>
      expect(operationCall).toHaveBeenCalledWith({
        objects: expect.objectContaining({
          graphSelections: [expect.objectContaining({ artifact: body })],
        }),
        color: '#E6E6E6',
        roughness: '60',
        opacity: '40',
        nodeToEdit: [['appearance', '']],
      })
    )
    expect(enterEditFlow).toHaveBeenCalledWith(
      expect.objectContaining({ operation: recovered })
    )

    kclManager.code += '\n// applied'
    kclManager.lastSuccessfulCode = kclManager.code
    emitModel('idle')
    expect(await application).toMatchObject({ status: 'applied' })
  })

  test('matches a saved Appearance by KCL target when the filtered selection has no artifact id', async () => {
    const { emitModel } = prepareAppearance()
    const body = {
      type: 'sweep',
      id: 'body-1',
      codeRef: { range: [0, 10, 0], pathToNode: [] },
    }
    getBodiesFromArtifactGraph.mockReturnValue(new Map([['body-1', body]]))
    getCodeRefsByArtifactId.mockReturnValue([body.codeRef])
    filterDialogSelection.mockImplementation((value: Selections) => ({
      graphSelections: value.graphSelections.map(({ codeRef }) => ({
        codeRef,
      })),
      otherSelections: [],
    }))
    getVariableExprsFromSelection.mockReturnValue({
      exprs: [
        {
          type: 'Name',
          name: { type: 'Identifier', name: 'block' },
          path: [],
          abs_path: false,
        },
      ],
    })
    kclManager.code =
      'block = extrude(profile, length = 12mm)\nappearance(block, color = "#E6E6E6", roughness = 60)'
    kclManager.lastSuccessfulCode = kclManager.code
    const saved = appearanceOperation(
      ['previous-execution-body'],
      ['roughness']
    )
    if (saved.type !== 'StdLibCall' || !saved.unlabeledArg)
      throw new Error('Expected an Appearance operation')
    const targetStart = kclManager.code.lastIndexOf('block')
    saved.unlabeledArg.sourceRange = [targetStart, targetStart + 5, 0]
    kclManager.operations = [saved]
    enterEditFlow.mockResolvedValue({
      type: 'Find and select command',
      data: {
        name: 'Appearance',
        groupId: 'modeling',
        argDefaultValues: {
          color: '#E6E6E6',
          roughness: '60',
          nodeToEdit: [['appearance', '']],
        },
      },
    })

    const application = applyLocalModelingSuggestion(
      {
        command: 'Appearance',
        argument: 'opacity',
        expression: '40',
        scope: 'selected',
      },
      { graphSelections: [], otherSelections: [] },
      undefined,
      () => undefined
    )
    await vi.waitFor(() =>
      expect(operationCall).toHaveBeenCalledWith({
        objects: expect.objectContaining({
          graphSelections: [expect.objectContaining({ codeRef: body.codeRef })],
        }),
        color: '#E6E6E6',
        roughness: '60',
        opacity: '40',
        nodeToEdit: [['appearance', '']],
      })
    )
    expect(enterEditFlow).toHaveBeenCalledWith(
      expect.objectContaining({ operation: saved })
    )
    expect(executeMock).not.toHaveBeenCalled()

    kclManager.code += '\n// applied'
    kclManager.lastSuccessfulCode = kclManager.code
    emitModel('idle')
    expect(await application).toMatchObject({ status: 'applied' })
  })

  test('does not edit an Appearance whose source names another body', async () => {
    prepareAppearance()
    const body = {
      type: 'sweep',
      id: 'body-1',
      codeRef: { range: [0, 10, 0], pathToNode: [['body', '']] },
    }
    getBodiesFromArtifactGraph.mockReturnValue(new Map([['body-1', body]]))
    getCodeRefsByArtifactId.mockReturnValue([body.codeRef])
    filterDialogSelection.mockImplementation((value) => value)
    kclManager.code =
      'block = extrude(profile, length = 12mm)\nother = clone(block)\nappearance(other, color = "#FFFFFF")'
    kclManager.lastSuccessfulCode = kclManager.code
    const unrelated = appearanceOperation(['mock-other'])
    if (unrelated.type !== 'StdLibCall' || !unrelated.unlabeledArg)
      throw new Error('Expected an Appearance operation')
    const targetStart = kclManager.code.lastIndexOf('other')
    unrelated.unlabeledArg.sourceRange = [targetStart, targetStart + 5, 0]
    executeMock.mockResolvedValue({
      operations: { map: { 0: [unrelated] } },
      filenames: {},
    })
    getVariableNameFromNodePath.mockReturnValue('block')

    const result = await applyLocalModelingSuggestion(
      {
        command: 'Appearance',
        argument: 'opacity',
        expression: '40',
        scope: 'selected',
      },
      { graphSelections: [], otherSelections: [] },
      undefined,
      () => undefined
    )
    expect(result.status).toBe('unavailable')
    expect(operationCall).not.toHaveBeenCalled()
  })

  test('sets opacity on a plain body without trusting stale appearance operations', async () => {
    const { emitModel } = prepareAppearance()
    const body = {
      type: 'sweep',
      id: 'body-1',
      codeRef: { range: [0, 10, 0], pathToNode: [] },
    }
    getBodiesFromArtifactGraph.mockReturnValue(new Map([['body-1', body]]))
    getCodeRefsByArtifactId.mockReturnValue([
      { range: [0, 10, 0], pathToNode: [] },
    ])
    filterDialogSelection.mockImplementation((value) => value)
    kclManager.code = 'block = extrude(profile, length = 12mm)'
    kclManager.lastSuccessfulCode = kclManager.code
    kclManager.operations = [appearanceOperation(['body-1'])]
    kclManager.lastSuccessfulOperations.map = {
      0: [appearanceOperation(['body-1'])],
    }
    const application = applyLocalModelingSuggestion(
      {
        command: 'Appearance',
        argument: 'opacity',
        expression: '40',
        scope: 'selected',
      },
      { graphSelections: [], otherSelections: [] },
      undefined,
      () => undefined
    )
    await vi.waitFor(() =>
      expect(operationCall).toHaveBeenCalledWith({
        objects: expect.objectContaining({
          graphSelections: [
            expect.objectContaining({
              artifact: expect.objectContaining({ id: 'body-1' }),
            }),
          ],
        }),
        color: '#E6E6E6',
        opacity: '40',
      })
    )

    kclManager.code = 'appearance opacity 40'
    kclManager.lastSuccessfulCode = kclManager.code
    emitModel('idle')
    expect(await application).toMatchObject({ status: 'applied' })
  })

  test('ignores commented Appearance calls when setting opacity', async () => {
    const { selection, emitModel } = prepareAppearance()
    kclManager.code =
      '// appearance(block, color = "#FFFFFF")\nblock = extrude(profile, length = 12mm)'
    kclManager.lastSuccessfulCode = kclManager.code

    const application = applyLocalModelingSuggestion(
      {
        command: 'Appearance',
        argument: 'opacity',
        expression: '40',
        scope: 'selected',
      },
      selection,
      undefined,
      () => undefined
    )
    await vi.waitFor(() => expect(operationCall).toHaveBeenCalledOnce())

    kclManager.code += '\n// applied'
    kclManager.lastSuccessfulCode = kclManager.code
    emitModel('idle')
    expect(await application).toMatchObject({ status: 'applied' })
  })

  test('does not overwrite a shared appearance while setting opacity', async () => {
    prepareAppearance()
    const selection = selectedBody('body-1')
    filterDialogSelection.mockReturnValue(selection)
    kclManager.code = 'appearance([block, other], color = "#FFFFFF")'
    kclManager.lastSuccessfulCode = kclManager.code
    kclManager.operations = [appearanceOperation(['body-1', 'body-2'])]
    const result = await applyLocalModelingSuggestion(
      {
        command: 'Appearance',
        argument: 'opacity',
        expression: '40',
        scope: 'selected',
      },
      selection,
      undefined,
      () => undefined
    )
    expect(result.status).toBe('unavailable')
    expect(operationCall).not.toHaveBeenCalled()
  })

  test('requires a selection for a body-specific edit when multiple bodies are visible', async () => {
    prepareAppearance()
    const body = (id: string) => ({
      type: 'sweep',
      id,
      codeRef: { range: [0, 10, 0], pathToNode: [] },
    })
    getBodiesFromArtifactGraph.mockReturnValue(
      new Map([
        ['body-1', body('body-1')],
        ['body-2', body('body-2')],
      ])
    )
    const result = await applyLocalModelingSuggestion(
      {
        command: 'Appearance',
        argument: 'opacity',
        expression: '40',
        scope: 'selected',
      },
      { graphSelections: [], otherSelections: [] },
      undefined,
      () => undefined
    )
    expect(result.status).toBe('needs-selection')
    expect(operationCall).not.toHaveBeenCalled()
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
    expect(operationCall).not.toHaveBeenCalled()
  })

  test('waits for Appearance to change and execute the selected solid', async () => {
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
    await vi.waitFor(() =>
      expect(operationCall).toHaveBeenCalledWith({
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
    expect(await application).toMatchObject({ status: 'applied' })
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
    expect(operationCall).not.toHaveBeenCalled()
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
    expect(operationCall).not.toHaveBeenCalled()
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
    expect(operationCall).not.toHaveBeenCalled()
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
    await vi.waitFor(() => expect(operationCall).toHaveBeenCalledOnce())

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
    await vi.waitFor(() => expect(operationCall).toHaveBeenCalledOnce())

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
    expect(operationCall).not.toHaveBeenCalled()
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
    expect(operationCall).not.toHaveBeenCalled()
  })
})
