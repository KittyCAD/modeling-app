import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { Operation } from '@rust/kcl-lib/bindings/Operation'
import { deferOperation } from '@src/lib/commands/operation'
import type { ModelingDocument } from '@src/lib/kcl/modeling/document'
import type { Selections } from '@src/machines/modelingSharedTypes'

const commandSnapshot = vi.hoisted(() => vi.fn())
const commandSubscribe = vi.hoisted(() => vi.fn())
const sendCommand = vi.hoisted(() => vi.fn())
const filterDialogSelection = vi.hoisted(() => vi.fn())
const initializeArguments = vi.hoisted(() => vi.fn())
const resolveArguments = vi.hoisted(() => vi.fn())
const getBodiesFromArtifactGraph = vi.hoisted(() => vi.fn())
const getCodeRefsByArtifactId = vi.hoisted(() => vi.fn())
const indexHideOperations = vi.hoisted(() => vi.fn())
const enterEditFlow = vi.hoisted(() => vi.fn())
const stringToKclExpression = vi.hoisted(() => vi.fn())
const waitForNextExecution = vi.hoisted(() => vi.fn())
const executeMock = vi.hoisted(() => vi.fn())
const getVariableExprsFromSelection = vi.hoisted(() => vi.fn())
const getVariableNameFromNodePath = vi.hoisted(() => vi.fn())
const jsAppSettings = vi.hoisted(() => vi.fn(() => ({})))
const embedNumericParameter = vi.hoisted(() => vi.fn())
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
  waitForNextExecution,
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
vi.mock('@src/lib/localModeling/minilmModel', () => ({
  loadMiniLM: async () => ({ embed: embedNumericParameter }),
}))

vi.mock('@src/lib/boot', () => ({
  app: {
    commands: {
      actor: { getSnapshot: commandSnapshot, subscribe: commandSubscribe },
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
  commandSubscribe.mockReset()
  sendCommand.mockReset()
  filterDialogSelection.mockReset()
  initializeArguments.mockReset()
  resolveArguments.mockReset()
  getBodiesFromArtifactGraph.mockReset()
  getCodeRefsByArtifactId.mockReset()
  indexHideOperations.mockReset().mockReturnValue(new Map())
  enterEditFlow.mockReset()
  stringToKclExpression.mockReset()
  waitForNextExecution.mockReset()
  executeMock.mockReset()
  getVariableExprsFromSelection.mockReset().mockReturnValue({ exprs: [] })
  getVariableNameFromNodePath.mockReset()
  embedNumericParameter.mockReset()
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
    args: { [selectionArgument]: { inputType: 'selection' } },
    machineActor: modelActor,
  }
  let commandState = 'Closed'
  let commandContext = {
    commands: [command],
    selectedCommand: undefined as typeof command | undefined,
    programmaticSubmission: false,
    reviewValidationError: undefined as string | undefined,
  }
  const commandListeners = new Set<(snapshot: unknown) => void>()
  commandSnapshot.mockImplementation(() => ({
    matches: (state: string) => state === commandState,
    context: commandContext,
  }))
  commandSubscribe.mockImplementation(
    (observer: { next: (snapshot: unknown) => void }) => {
      commandListeners.add(observer.next)
      return { unsubscribe: () => commandListeners.delete(observer.next) }
    }
  )
  const emitCommand = (
    state: string,
    changes: Partial<typeof commandContext> = {}
  ) => {
    commandState = state
    commandContext = { ...commandContext, ...changes }
    for (const next of commandListeners) next(commandSnapshot())
  }
  const emitModel = (state: string) => {
    modelState = state
    for (const next of modelListeners) next(modelActor.getSnapshot())
  }
  sendCommand.mockImplementation((event: { type: string }) => {
    if (event.type === 'Open') emitCommand('Open')
    if (event.type === 'Select command') {
      emitCommand('Gathering arguments', { selectedCommand: command })
    }
    if (event.type === 'Submit command programmatically') {
      emitCommand('Checking Arguments for Dialog', {
        programmaticSubmission: true,
      })
    }
  })
  filterDialogSelection.mockReturnValue(selection)
  initializeArguments.mockImplementation(async (context) =>
    Promise.resolve(context.argumentsToSubmit)
  )
  resolveArguments.mockImplementation(async (_context, values) =>
    Promise.resolve(values)
  )
  return { selection, emitCommand, emitModel }
}

const prepareAppearance = () => prepareModelingCommand('Appearance')

describe('local modeling application', () => {
  test.each([
    ['Chamfer', 'selection', 'length', '2mm', 'Applying chamfer'],
    ['Offset plane', 'plane', 'offset', '-10mm', 'Applying offset plane'],
    ['Translate', 'objects', 'x', '5mm', 'Applying translate'],
    ['Rotate', 'objects', 'angle', '30deg', 'Applying rotate'],
    ['Scale', 'objects', 'factor', '1.2', 'Applying scale'],
  ] as const)(
    'submits the selected %s command with its native argument',
    async (command, selectionArgument, argument, expression, applyingState) => {
      const { selection, emitCommand, emitModel } = prepareModelingCommand(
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
        expect(sendCommand).toHaveBeenCalledWith({
          type: 'Submit command programmatically',
          data: {
            argumentsToSubmit: {
              [selectionArgument]: selection,
              [argument]: expression,
              ...(command === 'Rotate' ? { axis: 'Z' } : {}),
            },
          },
        })
      )
      emitModel(applyingState)
      emitCommand('Closed', {
        selectedCommand: undefined,
        programmaticSubmission: false,
      })
      kclManager.code = `${command} applied`
      kclManager.lastSuccessfulCode = kclManager.code
      emitModel('idle')
      expect(await application).toEqual({ status: 'submitted' })
    }
  )

  test.each([
    ['opacity', '40'],
    ['color', '#0000FF'],
  ] as const)(
    'changes %s while preserving an existing material appearance',
    async (argument, expression) => {
      const { emitCommand, emitModel } = prepareAppearance()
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
        expect(sendCommand).toHaveBeenCalledWith({
          type: 'Submit command programmatically',
          data: {
            argumentsToSubmit: {
              objects: selection,
              color: argument === 'color' ? expression : '#00FF00',
              roughness: '25',
              ...(argument === 'opacity' ? { opacity: expression } : {}),
              nodeToEdit: [['body', '']],
            },
          },
        })
      )
      emitModel('Applying appearance')
      emitCommand('Closed', {
        selectedCommand: undefined,
        programmaticSubmission: false,
      })
      kclManager.code = `appearance ${argument} ${expression}`
      kclManager.lastSuccessfulCode = kclManager.code
      emitModel('idle')
      expect(await application).toEqual({ status: 'submitted' })
    }
  )

  test('moves the only visible body without a selection', async () => {
    const { emitCommand, emitModel } = prepareModelingCommand('Translate')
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
      expect(sendCommand).toHaveBeenCalledWith({
        type: 'Submit command programmatically',
        data: {
          argumentsToSubmit: {
            objects: expect.objectContaining({
              graphSelections: [expect.objectContaining({ artifact: body })],
            }),
            x: '5mm',
          },
        },
      })
    )
    emitModel('Applying translate')
    emitCommand('Closed', {
      selectedCommand: undefined,
      programmaticSubmission: false,
    })
    kclManager.code = 'Translate applied'
    kclManager.lastSuccessfulCode = kclManager.code
    emitModel('idle')
    expect(await application).toEqual({ status: 'submitted' })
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
    expect(sendCommand).not.toHaveBeenCalled()
  })

  test('resolves and edits a numeric parameter through its existing code command', async () => {
    const onSubmit = vi.fn(() => {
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
    embedNumericParameter.mockResolvedValue(new Float32Array([1, 0, 0.83, 0]))
    waitForNextExecution.mockResolvedValue('completed')
    expect(
      await applyLocalModelingSuggestion(
        {
          command: 'parameter.edit',
          argument: 'value',
          expression: '25mm',
          scope: 'named',
          targetName: 'height',
        },
        { graphSelections: [], otherSelections: [] },
        undefined,
        () => undefined
      )
    ).toEqual({ status: 'submitted' })
    expect(onSubmit).toHaveBeenCalledWith({
      nodeToEdit: expect.any(Array),
      value: expect.objectContaining({ valueText: '25mm' }),
    })
    expect(embedNumericParameter).toHaveBeenCalled()
  })

  test('uses the active Design Workspace document to edit a named parameter', async () => {
    const editNumericParameter = vi.fn().mockResolvedValue(undefined)
    const currentDocument = () =>
      ({
        getNumericParameterNames: () => ['blockHeight'],
        editNumericParameter,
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
    expect(result).toEqual({ status: 'submitted' })
    expect(editNumericParameter).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'blockHeight',
        expression: '20mm',
        beforeApply: expect.any(Function),
      })
    )
    expect(commandSnapshot).not.toHaveBeenCalled()
  })

  test('uses MiniLM to resolve an unambiguous parameter name in the active document', async () => {
    const editNumericParameter = vi.fn().mockResolvedValue(undefined)
    embedNumericParameter.mockResolvedValue(
      new Float32Array([1, 0, 0.83, 0, 0.65, 0, 0.69, 0])
    )
    const currentDocument = () =>
      ({
        getNumericParameterNames: () => [
          'blockHeight',
          'blockWidth',
          'blockDepth',
        ],
        editNumericParameter,
      }) as unknown as ModelingDocument

    const result = await applyLocalModelingSuggestion(
      {
        command: 'parameter.edit',
        argument: 'value',
        expression: '30mm',
        scope: 'named',
        targetName: 'height',
      },
      { graphSelections: [], otherSelections: [] },
      undefined,
      () => undefined,
      currentDocument
    )

    expect(result).toEqual({ status: 'submitted' })
    expect(embedNumericParameter).toHaveBeenCalledWith([
      'Change height to 30mm',
      'Change block height to 30mm',
      'Change block width to 30mm',
      'Change block depth to 30mm',
    ])
    expect(editNumericParameter).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'blockHeight', expression: '30mm' })
    )
  })

  test('does not edit when MiniLM cannot distinguish two height parameters', async () => {
    const editNumericParameter = vi.fn()
    embedNumericParameter.mockResolvedValue(
      new Float32Array([1, 0, 0.83, 0, 0.8, 0])
    )
    const currentDocument = () =>
      ({
        getNumericParameterNames: () => ['frontHeight', 'backHeight'],
        editNumericParameter,
      }) as unknown as ModelingDocument

    const result = await applyLocalModelingSuggestion(
      {
        command: 'parameter.edit',
        argument: 'value',
        expression: '30mm',
        scope: 'named',
        targetName: 'height',
      },
      { graphSelections: [], otherSelections: [] },
      undefined,
      () => undefined,
      currentDocument
    )

    expect(result.status).toBe('unavailable')
    expect(editNumericParameter).not.toHaveBeenCalled()
  })

  test('recolors the same solid by editing its latest color feature', async () => {
    const { emitCommand, emitModel } = prepareAppearance()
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
      expect(sendCommand).toHaveBeenCalledWith({
        type: 'Submit command programmatically',
        data: {
          argumentsToSubmit: {
            objects: selection,
            color: '#0000FF',
            nodeToEdit: [
              ['body', ''],
              [5, 'index'],
              ['expression', 'ExpressionStatement'],
            ],
          },
        },
      })
    )
    emitModel('Applying appearance')
    emitCommand('Closed', {
      selectedCommand: undefined,
      programmaticSubmission: false,
    })
    kclManager.code = 'appearance: blue'
    kclManager.lastSuccessfulCode = kclManager.code
    emitModel('idle')
    expect(await application).toEqual({ status: 'submitted' })
  })

  test('recovers the latest color feature instead of adding another call', async () => {
    const { emitCommand, emitModel } = prepareAppearance()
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
      expect(sendCommand).toHaveBeenCalledWith({
        type: 'Submit command programmatically',
        data: {
          argumentsToSubmit: {
            objects: selection,
            color: '#0000FF',
            nodeToEdit: [
              ['body', ''],
              [7, 'index'],
              ['expression', 'ExpressionStatement'],
            ],
          },
        },
      })
    )
    emitModel('Applying appearance')
    emitCommand('Closed', {
      selectedCommand: undefined,
      programmaticSubmission: false,
    })
    kclManager.code += '\n// applied'
    kclManager.lastSuccessfulCode = kclManager.code
    emitModel('idle')
    expect(await application).toEqual({ status: 'submitted' })
  })

  test.each([
    ['a different solid', [appearanceOperation(['body-2'])]],
    ['a shared color feature', [appearanceOperation(['body-1', 'body-2'])]],
    [
      'a later overlapping color feature',
      [
        appearanceOperation(['body-1']),
        appearanceOperation(['body-1', 'body-2']),
      ],
    ],
  ])('adds a new appearance after %s', async (_case, operations) => {
    const { emitCommand } = prepareAppearance()
    const selection = selectedBody('body-1')
    filterDialogSelection.mockReturnValue(selection)
    kclManager.code = 'appearance(block, color = "#FFFFFF")'
    kclManager.lastSuccessfulCode = kclManager.code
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
      expect(sendCommand).toHaveBeenCalledWith({
        type: 'Submit command programmatically',
        data: {
          argumentsToSubmit: { objects: selection, color: '#0000FF' },
        },
      })
    )
    emitCommand('Gathering arguments', {
      programmaticSubmission: false,
      reviewValidationError: 'Cancelled test submission.',
    })
    expect(await application).toEqual({
      status: 'unavailable',
      reason: 'Cancelled test submission.',
    })
  })

  test('colors every visible solid when the model is the target and nothing is selected', async () => {
    const { emitCommand, emitModel } = prepareAppearance()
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
      expect(sendCommand).toHaveBeenCalledWith({
        type: 'Submit command programmatically',
        data: {
          argumentsToSubmit: {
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
          },
        },
      })
    )
    emitModel('Applying appearance')
    emitCommand('Closed', {
      selectedCommand: undefined,
      programmaticSubmission: false,
    })
    kclManager.code = 'appearance: blue'
    kclManager.lastSuccessfulCode = kclManager.code
    emitModel('idle')
    expect(await application).toEqual({ status: 'submitted' })
  })

  test('edits opacity from the last successful appearance when live operations are missing', async () => {
    const { emitCommand, emitModel } = prepareAppearance()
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
      expect(sendCommand).toHaveBeenCalledWith({
        type: 'Submit command programmatically',
        data: {
          argumentsToSubmit: {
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
          },
        },
      })
    )
    emitModel('Applying appearance')
    emitCommand('Closed', {
      selectedCommand: undefined,
      programmaticSubmission: false,
    })
    kclManager.code = 'appearance opacity 40'
    kclManager.lastSuccessfulCode = kclManager.code
    emitModel('idle')
    expect(await application).toEqual({ status: 'submitted' })
  })

  test('recovers the latest Appearance operation when execution metadata is missing', async () => {
    const { emitCommand, emitModel } = prepareAppearance()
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
      expect(sendCommand).toHaveBeenCalledWith({
        type: 'Submit command programmatically',
        data: {
          argumentsToSubmit: {
            objects: expect.objectContaining({
              graphSelections: [expect.objectContaining({ artifact: body })],
            }),
            color: '#FFFFFF',
            opacity: '40',
            nodeToEdit: [
              ['body', ''],
              [7, 'index'],
            ],
          },
        },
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
    emitModel('Applying appearance')
    emitCommand('Closed', {
      selectedCommand: undefined,
      programmaticSubmission: false,
    })
    kclManager.code += '\n// applied'
    kclManager.lastSuccessfulCode = kclManager.code
    emitModel('idle')
    expect(await application).toEqual({ status: 'submitted' })
  })

  test('edits the existing Appearance when mock execution changes artifact ids', async () => {
    const { emitCommand, emitModel } = prepareAppearance()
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
      expect(sendCommand).toHaveBeenCalledWith({
        type: 'Submit command programmatically',
        data: {
          argumentsToSubmit: {
            objects: expect.objectContaining({
              graphSelections: [expect.objectContaining({ artifact: body })],
            }),
            color: '#E6E6E6',
            roughness: '60',
            opacity: '40',
            nodeToEdit: [['appearance', '']],
          },
        },
      })
    )
    expect(enterEditFlow).toHaveBeenCalledWith(
      expect.objectContaining({ operation: recovered })
    )
    emitModel('Applying appearance')
    emitCommand('Closed', {
      selectedCommand: undefined,
      programmaticSubmission: false,
    })
    kclManager.code += '\n// applied'
    kclManager.lastSuccessfulCode = kclManager.code
    emitModel('idle')
    expect(await application).toEqual({ status: 'submitted' })
  })

  test('matches a saved Appearance by KCL target when the filtered selection has no artifact id', async () => {
    const { emitCommand, emitModel } = prepareAppearance()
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
      expect(sendCommand).toHaveBeenCalledWith({
        type: 'Submit command programmatically',
        data: {
          argumentsToSubmit: {
            objects: expect.objectContaining({
              graphSelections: [
                expect.objectContaining({ codeRef: body.codeRef }),
              ],
            }),
            color: '#E6E6E6',
            roughness: '60',
            opacity: '40',
            nodeToEdit: [['appearance', '']],
          },
        },
      })
    )
    expect(enterEditFlow).toHaveBeenCalledWith(
      expect.objectContaining({ operation: saved })
    )
    expect(executeMock).not.toHaveBeenCalled()
    emitModel('Applying appearance')
    emitCommand('Closed', {
      selectedCommand: undefined,
      programmaticSubmission: false,
    })
    kclManager.code += '\n// applied'
    kclManager.lastSuccessfulCode = kclManager.code
    emitModel('idle')
    expect(await application).toEqual({ status: 'submitted' })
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
    expect(sendCommand).not.toHaveBeenCalled()
  })

  test('sets opacity on a plain body without trusting stale appearance operations', async () => {
    const { emitCommand, emitModel } = prepareAppearance()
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
      expect(sendCommand).toHaveBeenCalledWith({
        type: 'Submit command programmatically',
        data: {
          argumentsToSubmit: {
            objects: expect.objectContaining({
              graphSelections: [
                expect.objectContaining({
                  artifact: expect.objectContaining({ id: 'body-1' }),
                }),
              ],
            }),
            color: '#E6E6E6',
            metalness: '60',
            roughness: '40',
            opacity: '40',
          },
        },
      })
    )
    emitModel('Applying appearance')
    emitCommand('Closed', {
      selectedCommand: undefined,
      programmaticSubmission: false,
    })
    kclManager.code = 'appearance opacity 40'
    kclManager.lastSuccessfulCode = kclManager.code
    emitModel('idle')
    expect(await application).toEqual({ status: 'submitted' })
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
    expect(sendCommand).not.toHaveBeenCalled()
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
    expect(sendCommand).not.toHaveBeenCalled()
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
    expect(sendCommand).not.toHaveBeenCalled()
  })

  test('waits for Appearance to change and execute the selected solid', async () => {
    const { selection, emitCommand, emitModel } = prepareAppearance()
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
      expect(sendCommand).toHaveBeenCalledWith({
        type: 'Submit command programmatically',
        data: {
          argumentsToSubmit: { objects: selection, color: '#0000FF' },
        },
      })
    )
    let settled = false
    void application.then(() => {
      settled = true
    })
    await Promise.resolve()
    expect(settled).toBe(false)
    emitModel('Applying appearance')
    emitCommand('Closed', {
      selectedCommand: undefined,
      programmaticSubmission: false,
    })
    await Promise.resolve()
    expect(settled).toBe(false)
    kclManager.code = 'appearance: blue'
    kclManager.lastSuccessfulCode = kclManager.code
    emitModel('idle')
    expect(await application).toEqual({ status: 'submitted' })
  })

  test('reports validation failure instead of claiming the command ran', async () => {
    const { selection, emitCommand } = prepareAppearance()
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
      expect(sendCommand).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'Submit command programmatically' })
      )
    )
    emitCommand('Gathering arguments', {
      programmaticSubmission: false,
      reviewValidationError: 'The color could not be applied.',
    })
    expect(await application).toEqual({
      status: 'unavailable',
      reason: 'The color could not be applied.',
    })
    expect(kclManager.code).toBe('original KCL')
  })

  test('reports a modeling failure after command validation succeeds', async () => {
    const { selection, emitCommand, emitModel } = prepareAppearance()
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
      expect(sendCommand).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'Submit command programmatically' })
      )
    )
    emitModel('Applying appearance')
    emitCommand('Closed', {
      selectedCommand: undefined,
      programmaticSubmission: false,
    })
    emitModel('idle')
    expect(await application).toEqual({
      status: 'unavailable',
      reason:
        'The command did not change the model. Review the model and retry.',
    })
  })

  test('does not claim success when changed KCL did not execute', async () => {
    const { selection, emitCommand, emitModel } = prepareAppearance()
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
      expect(sendCommand).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'Submit command programmatically' })
      )
    )
    emitModel('Applying appearance')
    emitCommand('Closed', {
      selectedCommand: undefined,
      programmaticSubmission: false,
    })
    kclManager.code = 'appearance: blue'
    emitModel('idle')
    expect(await application).toEqual({
      status: 'unavailable',
      reason:
        'The code changed, but the model did not finish executing. Review the result before retrying.',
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
