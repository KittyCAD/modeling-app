import { join } from 'path'
import type { NodePath } from '@rust/kcl-lib/bindings/NodePath'
import type { OpKclValue } from '@rust/kcl-lib/bindings/Operation'
import type { Operation } from '@rust/kcl-lib/bindings/Operation'
import { defaultSourceRange } from '@src/lang/sourceRange'
import { topLevelRange } from '@src/lang/util'
import { loadAndInitialiseWasmInstance } from '@src/lang/wasmUtilsNode'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { modelingMachine } from '@src/machines/modelingMachine'
import type { Selections } from '@src/machines/modelingSharedTypes'
const WASM_PATH = join(process.cwd(), 'public/kcl_wasm_lib_bg.wasm')

import {
  type SourceRange,
  assertParse,
  getAllOperations,
  recast,
  defaultNodePath,
  nodePathFromRange,
  pathToNodeFromRustNodePath,
} from '@src/lang/wasm'
import type { Artifact, ArtifactGraph } from '@src/lang/wasm'
import { runCommand } from '@src/lib/commands/operation'
import { openMachineTestView } from '@src/lib/kcl/machine/hostTestUtils'
import { openMachineModelingOwner } from '@src/lib/kcl/machine/host'
import { resolveArguments } from '@src/components/ModelingDialog/arguments'
import {
  enterEditFlow,
  filterOperations,
  getHideOpByArtifactId,
  getHideOpForArtifact,
  getOperationCalculatedDisplay,
  getOperationIcon,
  getOperationLabel,
  getOperationVariableName,
  groupNestedOperations,
  groupOperationTypeStreaks,
  indexHideOperations,
  isFunctionCallOperation,
  prepareToEditFunctionCall,
} from '@src/lib/operations'
import { buildOperationTree } from '@src/lib/kcl/featureTree/featureTreeOperationTree'
import { modelingCommandCodemods } from '@src/lib/commandBarConfigs/modelingCommandCodemods'
import type { ModelingCommandSchema } from '@src/lib/commandBarConfigs/modelingCommandConfig'
import {
  getCalculatedKclExpressionValue,
  stringToKclExpression,
} from '@src/lib/kclHelpers'
import { enginelessExecutor } from '@src/lib/testHelpers'
import { isErr } from '@src/lib/trap'
import { buildTheWorldAndNoEngineConnection } from '@src/unitTestUtils'
import { describe, expect, it, onTestFinished, vi } from 'vitest'

function stdlib(name: string): Operation {
  return {
    type: 'StdLibCall',
    name,
    unlabeledArg: null,
    labeledArgs: {},
    nodePath: defaultNodePath(),
    sourceRange: defaultSourceRange(),
    isError: false,
  }
}

function hideOperationOf(value: OpKclValue): Operation {
  return {
    type: 'StdLibCall',
    name: 'hide',
    unlabeledArg: {
      sourceRange: defaultSourceRange(),
      value,
    },
    labeledArgs: {},
    nodePath: defaultNodePath(),
    sourceRange: defaultSourceRange(),
    isError: false,
  }
}

function hideOperation(searchId: string): Operation {
  return hideOperationOf({
    type: 'Solid',
    value: { artifactId: searchId },
  })
}

function compositeSolidArtifact(
  id: string,
  sourceRange: SourceRange,
  nodePath: NodePath = defaultNodePath()
): Artifact {
  return {
    type: 'compositeSolid',
    id,
    consumed: false,
    subType: 'subtract',
    solidIds: [],
    toolIds: [],
    codeRef: {
      range: sourceRange,
      nodePath,
      pathToNode: [],
    },
  }
}

function segmentArtifact(id: string): Extract<Artifact, { type: 'segment' }> {
  return {
    type: 'segment',
    id,
    pathId: 'path-id',
    edgeIds: [],
    codeRef: {
      range: defaultSourceRange(),
      nodePath: defaultNodePath(),
      pathToNode: [],
    },
    commonSurfaceIds: [],
  }
}

function pathArtifact(id: string): Artifact {
  return {
    type: 'path',
    id,
    subType: 'sketch',
    planeId: 'plane-id',
    segIds: [],
    consumed: false,
    trajectorySweepId: null,
    codeRef: {
      range: defaultSourceRange(),
      nodePath: defaultNodePath(),
      pathToNode: [['body', '']],
    },
  }
}

function sweepArtifact(id: string, pathId: string): Artifact {
  return {
    type: 'sweep',
    id,
    subType: 'extrusion',
    pathId,
    surfaceIds: [],
    edgeIds: [],
    codeRef: {
      range: defaultSourceRange(),
      nodePath: defaultNodePath(),
      pathToNode: [['body', '']],
    },
    trajectoryId: null,
    method: 'new',
    consumed: false,
    patternIds: [],
  }
}

function sweepEdgeArtifact(
  id: string,
  segId: string,
  sweepId: string
): Artifact {
  return {
    type: 'sweepEdge',
    id,
    subType: 'opposite',
    segId,
    cmdId: '',
    sweepId,
    commonSurfaceIds: [],
  }
}

function capArtifact(id: string, sweepId: string): Artifact {
  return {
    type: 'cap',
    id,
    subType: 'end',
    sweepId,
    pathIds: [],
    edgeCutEdgeIds: [],
    faceCodeRef: {
      range: defaultSourceRange(),
      nodePath: defaultNodePath(),
      pathToNode: [['body', '']],
    },
    cmdId: '',
  }
}

function toArtifactGraph(artifacts: Artifact[]): ArtifactGraph {
  return new Map(artifacts.map((artifact) => [artifact.id, artifact]))
}

const EMPTY_SELECTIONS = {
  graphSelections: [],
  otherSelections: [],
}

function sketchBlockBegin(index = 0): Operation {
  return {
    type: 'GroupBegin',
    group: {
      type: 'SketchBlock',
      sketchId: index + 1,
    },
    nodePath: defaultNodePath(),
    sourceRange: defaultSourceRange(),
  }
}

function sketchBlockEnd(): Operation {
  return {
    type: 'GroupEnd',
  }
}

function userCall(name: string): Operation {
  return {
    type: 'GroupBegin',
    group: {
      type: 'FunctionCall',
      name,
      functionSourceRange: defaultSourceRange(),
      unlabeledArg: null,
      labeledArgs: {},
    },
    nodePath: defaultNodePath(),
    sourceRange: defaultSourceRange(),
  }
}

function userReturn(): Operation {
  return {
    type: 'GroupEnd',
  }
}

function moduleBegin(name: string): Operation {
  return {
    type: 'ModuleInstance',
    name,
    moduleId: 0,
    nodePath: defaultNodePath(),
    sourceRange: defaultSourceRange(),
  }
}

describe('operations.test.ts', () => {
  async function loadFunctionCall(code: string, before?: string) {
    const opened = await openMachineTestView('local', before ?? code)
    onTestFinished(opened.dispose)
    const {
      view: { editor },
      native,
      behavior,
      scene,
      deps,
      invalidated,
    } = opened
    let owner = opened.owner
    if (before) {
      // Re-render in the same runtime so KCL can reuse the previous call.
      await owner.dispose()
      editor.dispatch({
        changes: { from: 0, to: editor.state.doc.length, insert: code },
      })
      await native.execute({
        src: '/main.kcl',
        files: new Map([['/main.kcl', new TextEncoder().encode(code)]]),
      })
      const next = await openMachineModelingOwner(
        behavior,
        scene,
        deps,
        invalidated
      )
      if (isErr(next)) throw next
      owner = next
      onTestFinished(() => next.dispose())
    }
    const { model: kclManager, rust: rustContext } = owner
    const calls = getAllOperations(kclManager.lastSuccessfulOperations).filter(
      isFunctionCallOperation
    )
    if (!calls.length) throw new Error('Expected a function call')
    const render = vi.fn(async () => {})
    const prepare = (operation = calls[0]) =>
      prepareToEditFunctionCall({
        operation,
        kclManager,
        owningView: { editor, render, isCurrent: () => true },
      })
    return {
      kclManager,
      rustContext,
      commands: deps.commands,
      editor,
      render,
      prepare,
      calls,
      operation: calls[0],
    }
  }

  async function editCall(code: string, before?: string) {
    const loaded = await loadFunctionCall(code, before)
    const { commands, kclManager, rustContext } = loaded
    const edit = await loaded.prepare()
    if (isErr(edit)) throw edit
    const { command, argDefaultValues } = edit
    async function resolve(overrides: Record<string, string>) {
      const values = await resolveArguments(
        { selectedCommand: command, argumentsToSubmit: {} },
        { ...argDefaultValues, ...overrides },
        rustContext,
        kclManager.ast
      )
      if (isErr(values)) throw values
      return values
    }
    const review = async (overrides: Record<string, string>) =>
      command.reviewValidation?.({
        ...commands.actor.getSnapshot().context,
        argumentsToSubmit: await resolve(overrides),
      })
    const submit = async (overrides: Record<string, string>) =>
      runCommand(command, await resolve(overrides))
    return { ...loaded, ...edit, resolve, review, submit }
  }

  it.each([
    {
      target: 'f(20)',
      before: 'f(10)',
      after: 'f(10)\nb = f(20)',
      expected: [['10'], ['20']],
    },
    {
      target: 'sketch',
      before: 'f(10)',
      after: 'f(10)\ns = sketch(on = XY) {}',
      expected: [['10']],
    },
    {
      target: 'f(20)',
      before: 'f(10) - f(20)',
      after: 'f(10) - f(20)',
      expected: [['10'], ['20']],
    },
  ])(
    'opens the right inputs when a cached offset points at $target in $after',
    async ({ target, before, after, expected }) => {
      const prefix = `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn f(@x) { return x }
a = `
      const offset = after.indexOf(target)
      const { calls, prepare } = await loadFunctionCall(
        prefix + after,
        prefix + ' '.repeat(offset) + before
      )
      const inputs = []
      for (const call of calls) {
        const edit = await prepare(call)
        if (isErr(edit)) throw edit
        inputs.push(Object.values(edit.argDefaultValues))
      }
      expect(inputs).toEqual(expected)
    }
  )

  it('saves valid KCL before asking the renderer to handle a zero radius', async () => {
    const code = `@settings(kclVersion = 3.0)
fn coil(radius) {
  return helix(revolutions = 5, angleStart = 0, radius = radius, length = 20mm, axis = Z)
}
part = coil(radius = 10mm)`
    const { review, submit, editor, render } = await editCall(code)
    const change = { argument0: '0mm' }
    expect(await review(change)).toBeUndefined()
    expect(editor.contents.peek()).toBe(code)
    expect(await submit(change)).toBeUndefined()
    expect(editor.contents.peek()).toBe(
      code.replace('radius = 10mm', 'radius = 0mm')
    )
    expect(render).toHaveBeenCalledOnce()
    expect(editor.undo()).toBe(true)
    expect(editor.contents.peek()).toBe(code)
  })

  it.each([
    '10mm as originalHeight',
    '3 + (4 * 3 /* note */)',
    '3 + (4 * 3 // note\n)',
  ])('preserves %s exactly when changing another field', async (height) => {
    const code = `@settings(kclVersion = 3.0, experimentalFeatures = allow)
@(feature_tree = true)
fn post(height, doubled) { return if doubled { height * 2 } else { height } }
pillar = post(height = ${height}, doubled = false)`
    const { argDefaultValues, review, submit, editor } = await editCall(code)
    expect(argDefaultValues.argument0).toBe(height)
    expect(await review({ argument0: '12' })).toBeUndefined()
    const change = { argument1: 'true' }
    expect(await review(change)).toBeUndefined()
    expect(await submit(change)).toBeUndefined()
    expect(editor.contents.peek()).toBe(
      code.replace('doubled = false', 'doubled = true')
    )
  })

  it('parses a KCL 4 argument without executing it outside its call scope', async () => {
    const { rustContext, command, argDefaultValues, resolve } =
      await editCall(`@settings(kclVersion = "4.0-preview", experimentalFeatures = allow)
@(feature_tree = false)
fn rating(body: Block) { return 2 }
@(feature_tree = true)
fn post(height) { return height }
score = post(height = rating() {})`)
    const height = command.args?.argument0
    if (height?.inputType !== 'kcl') throw new Error('Expected a KCL field')
    expect(argDefaultValues.argument0).toBe('rating() {}')
    const evaluate = vi.spyOn(rustContext, 'evaluateExpression')
    const value = await getCalculatedKclExpressionValue(
      'rating() {}',
      rustContext,
      height
    )
    expect(value).toMatchObject({ astNode: { type: 'CallExpressionKw' } })
    expect(await resolve({ argument0: 'rating() {} ' })).toMatchObject({
      argument0: { valueText: 'rating() {}' },
    })
    expect(evaluate).not.toHaveBeenCalled()
  })

  it.each([
    [
      'repeated wrapper',
      'multiple',
      `@(feature_tree = true)
fn post(height) { return height }
@(feature_tree = false)
fn wrapper(@h) { return post(height = h) }
a = wrapper(10mm)
b = wrapper(20mm)`,
    ],
    [
      'single wrapper',
      'inside function bodies',
      `@(feature_tree = true)
fn post(height) { return height }
@(feature_tree = false)
fn wrapper() { return post(height = 10mm) }
result = wrapper()`,
    ],
    [
      'hidden execution',
      'inside function bodies',
      `@(feature_tree = true)
fn visible(height) { return height }
@(feature_tree = false)
fn hidden(height) { return height }
@(feature_tree = false)
fn wrapper(f) { return f(height = 10mm) }
a = wrapper(f = visible)
b = wrapper(f = hidden)`,
    ],
    [
      'map callback',
      'callback',
      `@(feature_tree = true)
fn post(@height) { return height }
heights = map([10mm], f = post)`,
    ],
  ])('directs a %s to the code editor', async (_, message, body) => {
    const { prepare } = await loadFunctionCall(
      `@settings(kclVersion = 3.0)\n${body}`
    )
    expect(await prepare()).toMatchObject({
      message: expect.stringContaining(message),
    })
  })

  it('does not edit a pipe through a shortened Engine sketch path', async () => {
    const { operation, prepare } =
      await loadFunctionCall(`@settings(kclVersion = 3.0)
@(feature_tree = true)
fn shelf(@h, by? = 1mm) { return offsetPlane(XY, offset = h + by) }
by = 20mm
s = sketch(on = 5mm |> shelf(10mm)) {}`)
    const steps = operation.nodePath.steps
    const arg = steps.findIndex((step) => step.type === 'CallKwArg')
    expect(arg).toBeGreaterThan(0)
    steps.splice(arg, steps.length - arg, { type: 'CallKwArgs' })
    expect(await prepare()).toMatchObject({
      message: expect.stringContaining('sketch argument'),
    })
  })

  it.each([
    ['2', '10'],
    ['nothing()', '10'],
    ['nothing()', '[1, 2]'],
    ['nothing()', '[1, 2, 3]'],
    ['nothing()', '1, 2'],
  ])(
    'rejects repeated shorthand when by = %s and the input is %s',
    async (by, input) => {
      const code = `@settings(kclVersion = 3.0, experimentalFeatures = allow)
@(feature_tree = false)
fn nothing(value?) { return value }
@(feature_tree = true)
fn myDiff(@x${input === '1, 2' ? ': [number; 2]' : ''}, height, by? = 1) { return height }
by = ${by}
answer = myDiff(${input}, by, by, height = 10)`
      // Debug Wasm asserts on duplicate shorthand, so only the editor sees the duplicate.
      const { prepare, kclManager, operation } = await loadFunctionCall(
        code.replace('by, by,', 'by,')
      )
      if (input === '[1, 2, 3]') {
        operation.group.inputIndex = undefined
        // Cached array end can line up with the end of the repeated name.
        const array = operation.group.unlabeledArg
        if (array) array.sourceRange[1] = code.indexOf(', height = 10)')
      }
      vi.spyOn(kclManager, 'code', 'get').mockReturnValue(code)
      kclManager.lastSuccessfulCode = code
      expect(await prepare()).toMatchObject({
        message: expect.stringMatching(
          /supplies by more than once|repeated array values/
        ),
      })
    }
  )

  it.each([
    ['@body: Block', 'post(height) {}'],
    ['@values: [number; 2]', 'post(height, n, n)'],
  ])('keeps shorthand editable alongside %s', async (input, call) => {
    const code = `@settings(kclVersion = "4.0-preview", experimentalFeatures = allow)
@(feature_tree = true)
fn post(${input}, height) { return height }
height = 10mm
n = 3
answer = ${call}`
    const edit = await editCall(code, code.replace('answer = ', 'answer =   '))
    expect(edit.argDefaultValues).toEqual({ argument0: 'height' })
    expect(edit.command.args?.argument0.displayName).toBe('height')
    expect(await edit.review({ argument0: '20mm' })).toBeUndefined()
  })

  it('keeps a qualified input separate from shorthand after formatting leaves cached ranges behind', async () => {
    const code = `@settings(kclVersion = 3.0, experimentalFeatures = allow)
import "std::math"
@(feature_tree = true)
fn plus(@x, PI, input) { return x + PI + input }
sum = plus(math::PI, PI, input = 2 + 3)`
    const formatted = code.replace(
      'plus(math::PI, PI, input = 2 + 3)',
      '  plus( math::PI, PI, input=2+3)'
    )
    const { prepare } = await loadFunctionCall(formatted, code)
    const edit = await prepare()
    if (isErr(edit)) throw edit
    expect(Object.values(edit.argDefaultValues)).toEqual([
      'math::PI',
      'PI',
      '2+3',
    ])
    expect(edit.command.args?.argument0.displayName).toBe('Unlabeled input')
    expect(edit.command.args?.argument2.displayName).toBe('input')
  })

  it.each([
    { args: 'by, 10', defaults: ['by', '10'], index: 1 },
    { args: '10, by', defaults: ['10', 'by'], index: 0 },
  ])(
    'finds the input in increment($args) after formatting, including older executions',
    async ({ args, defaults, index }) => {
      const code = `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn increment(@x, by) { return x + by }
by = 2
answer = increment(${args})`
      const { operation, prepare } = await loadFunctionCall(
        code,
        code.replace(args, '    ' + args)
      )
      expect(operation.group.inputIndex).toBe(index)
      for (const position of [index, undefined]) {
        operation.group.inputIndex = position
        const edit = await prepare()
        if (isErr(edit)) throw edit
        expect(Object.values(edit.argDefaultValues)).toEqual(defaults)
        expect(edit.command.args?.[`argument${index}`].displayName).toBe(
          'Unlabeled input'
        )
      }
    }
  )

  it('keeps the explicit input when by is provided', async () => {
    const { review } = await editCall(`@settings(kclVersion = 3.0)
@(feature_tree = true)
fn increment(@x, by? = 1) { return x + by }
by = 20
answer = 5 |> increment(10)`)
    expect(await review({ argument0: 'by + 1' })).toBeUndefined()
    expect(await review({ argument0: 'by' })).toMatchObject({
      message: expect.stringContaining('shorthand argument'),
    })
  })

  it.each([
    ['2', '5 |> myDiff(10, by)'],
    ['nothing()', 'myDiff(10, by)'],
  ])('rejects duplicate shorthand for by = %s', async (by, call) => {
    const { review } = await editCall(`@settings(kclVersion = 3.0)
@(feature_tree = false)
fn nothing(value?) { return value }
@(feature_tree = true)
fn myDiff(@x, by? = 1) { return x - by }
by = ${by}
answer = ${call}`)
    expect(await review({ argument0: 'by' })).toMatchObject({
      message: expect.stringContaining('shorthand argument'),
    })
  })

  it.each(['', '5 |> '])(
    'uses the old shorthand name as input when the same edit expands it with prefix %s',
    async (prefix) => {
      const code = `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn increment(@x, by) { return x + by }
by = 20
answer = ${prefix}increment(10, by)`
      const { review, submit, editor } = await editCall(code)
      const change = { argument0: 'by', argument1: '3' }
      expect(await review(change)).toBeUndefined()
      expect(await submit(change)).toBeUndefined()
      expect(editor.contents.peek()).toBe(
        code.replace('10, by)', 'by, by = 3)')
      )
      expect(editor.undo()).toBe(true)
      expect(editor.contents.peek()).toBe(code)
    }
  )

  it('skips an omitted optional argument named constructor', async () => {
    const { argDefaultValues } = await editCall(`@settings(kclVersion = 3.0)
@(feature_tree = true)
fn post(height, constructor? = 5) { return height }
@(feature_tree = false)
fn nothing(value?) { return value }
answer = post(height = 10, constructor = nothing())`)
    expect(argDefaultValues).toEqual({ argument0: '10' })
  })

  it('suggests earlier scalars in the active branch and respects shadowing', async () => {
    const { command } = await editCall(`@settings(kclVersion = 3.0)
@(feature_tree = true)
fn post(height) { return height }
width = 50mm
outer = 2mm
result = if true {
  title = "Title"
  _title = "Internal"
  width = [2mm, 3mm]
  size = width[0]
  visible = true
  post(height = size)
} else { 0mm }
later = 10mm`)
    expect(command.args?.argument0).toMatchObject({
      variableSuggestions: ['title', 'size', 'visible'],
    })
  })

  it('suggests sketch-local scalars without offering shadowed arrays', async () => {
    const { command } = await editCall(`@settings(kclVersion = 3.0)
@(feature_tree = true)
fn post(height) { return height }
width = 50mm
radius = 10mm
s = sketch(on = XY) {
  width = [2mm, 3mm]
  size = width[0]
  h = post(height = size)
}`)
    expect(command.args?.argument0).toMatchObject({
      variableSuggestions: ['size'],
    })
  })

  it('can reopen and edit a scalar pipe substitution', async () => {
    const { argDefaultValues, command, resolve } =
      await editCall(`@settings(kclVersion = 3.0)
@(feature_tree = true)
fn increment(@x) { return x + 1 }
start = 5
answer = start |> increment(%)`)
    expect(command.args?.argument0).toMatchObject({ variableSuggestions: [] })
    expect(argDefaultValues).toEqual({ argument0: '%' })
    expect(await resolve({})).toMatchObject({ argument0: { valueText: '%' } })
  })

  it('opens an array bound call and blocks stale edits', async () => {
    const code = `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn floorCount(@n) {
  count = n + 1
  return count
}
levels = [0..<floorCount((8 + 2) / 2)]
`
    const {
      kclManager,
      prepare,
      editor,
      render,
      review,
      submit,
      argDefaultValues,
    } = await editCall(code)
    const { path, modelingState } = kclManager
    if (!modelingState) throw new Error('Missing Modeling state')
    expect(argDefaultValues.argument0).toBe('(8 + 2) / 2')
    const change = { argument0: '10' }
    expect(await review(change)).toBeUndefined()
    expect(await submit({ argument0: '20' })).toBeInstanceOf(Error)
    for (const mode of ['animating to sketch solve mode', 'sketchSolveMode']) {
      kclManager.modelingState = modelingMachine.resolveState({
        value: mode,
        context: modelingState.context,
      })
      expect(await prepare()).toBeInstanceOf(Error)
      expect(await submit(change)).toBeInstanceOf(Error)
    }
    kclManager.modelingState = modelingState
    kclManager.path = 'another-file.kcl'
    const stale = new Error(
      'The code changed. Close this dialog and reopen the function to edit it.'
    )
    expect(await review(change)).toEqual(stale)
    expect(await submit(change)).toEqual(stale)
    kclManager.path = path
    vi.spyOn(kclManager, 'code', 'get').mockReturnValue(`${code}\nnewValue = 1`)
    expect(await prepare()).toBeInstanceOf(Error)
    expect(await submit(change)).toEqual(stale)
    expect(editor.contents.peek()).toBe(code)
    expect(render).not.toHaveBeenCalled()
  })

  it.each([
    { expression: 'increment(by, 10)', position: 1 },
    { expression: '10 |> increment(by, extra)', position: undefined },
  ])(
    'tracks only a written positional input in $expression',
    async ({ expression, position }) => {
      const { instance, rustContext, engineCommandManager } =
        await buildTheWorldAndNoEngineConnection()
      onTestFinished(() => {
        engineCommandManager.tearDown({
          route: 'user-requested',
          initiatedBy: 'client',
        })
      })
      const code = `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn increment(@x, by, extra? = 0) { return x + by + extra }
by = 2
extra = 1
answer = ${expression}`
      const { operations } = await enginelessExecutor(
        assertParse(code, instance),
        rustContext
      )
      const call = getAllOperations(operations).find(
        (op) => op.type === 'GroupBegin' && op.group.type === 'FunctionCall'
      )
      if (call?.type !== 'GroupBegin' || call.group.type !== 'FunctionCall')
        throw new Error('Missing function call')
      expect(call.group.inputIndex).toBe(position)
    }
  )

  it('shows one top-level definition in source order before repeated calls', async () => {
    const { instance, rustContext, engineCommandManager } =
      await buildTheWorldAndNoEngineConnection()
    onTestFinished(() => {
      engineCommandManager.tearDown({
        route: 'user-requested',
        initiatedBy: 'client',
      })
    })
    const code = `@settings(kclVersion = 3.0)
height = 2mm
export fn makePlane(size) {
  fn inner(value) { return offsetPlane(XY, offset = value) }
  return inner(value = size)
}
first = makePlane(size = height)
second = makePlane(size = 5mm)
@(feature_tree = false)
fn hidden(value) { return value }
fn unused(value) { return value }
`
    const program = assertParse(code, instance)
    const { operations } = await enginelessExecutor(program, rustContext)
    const rows = buildOperationTree(operations, 0, program)
    const call = {
      type: 'GroupBegin',
      group: { type: 'FunctionCall', name: 'makePlane' },
    }
    expect(rows).toMatchObject([
      { type: 'VariableDeclaration', name: 'height' },
      {
        type: 'FunctionDefinition',
        name: 'makePlane',
        sourceRange: [code.indexOf('export fn'), code.indexOf('\nfirst'), 0],
      },
      call,
      call,
      { type: 'FunctionDefinition', name: 'unused' },
    ])
    expect(getOperationIcon(userCall('makePlane'))).toBe('functionCall')
    expect(getOperationIcon(sketchBlockBegin())).toBe('sketch')
  })

  describe('body visibility operations', () => {
    it('finds a hide operation by direct artifact id', () => {
      const artifact = compositeSolidArtifact('body-artifact', [0, 10, 0])
      const hideOp = hideOperation('body-artifact')

      const result = getHideOpForArtifact({
        operations: [hideOp],
        artifact,
        artifactGraph: toArtifactGraph([artifact]),
      })

      expect(result).toBe(hideOp)
    })

    it('finds a hide operation for equivalent boolean result artifacts', () => {
      const sourceRange: SourceRange = [0, 24, 0]
      const nodePath = defaultNodePath()
      const hiddenArtifact = compositeSolidArtifact(
        'hidden-result-artifact',
        sourceRange,
        nodePath
      )
      const bodyRowArtifact = compositeSolidArtifact(
        'body-row-artifact',
        sourceRange,
        nodePath
      )
      const hideOp = hideOperation(hiddenArtifact.id)

      const result = getHideOpForArtifact({
        operations: [hideOp],
        artifact: bodyRowArtifact,
        artifactGraph: toArtifactGraph([hiddenArtifact, bodyRowArtifact]),
      })

      expect(result).toBe(hideOp)
    })

    it('does not find a hide operation for a different boolean operation', () => {
      const hiddenArtifact = compositeSolidArtifact(
        'hidden-result-artifact',
        [0, 24, 0]
      )
      const visibleArtifact = compositeSolidArtifact(
        'visible-result-artifact',
        [30, 54, 0]
      )
      const hideOp = hideOperation(hiddenArtifact.id)

      const result = getHideOpForArtifact({
        operations: [hideOp],
        artifact: visibleArtifact,
        artifactGraph: toArtifactGraph([hiddenArtifact, visibleArtifact]),
      })

      expect(result).toBeUndefined()
    })
  })

  it('keeps the first hide for each body across modules', () => {
    const first = hideOperation('body-a')
    const grouped = hideOperationOf({
      type: 'Array',
      value: [
        { type: 'Solid', value: { artifactId: 'body-a' } },
        { type: 'Solid', value: { artifactId: 'body-b' } },
      ],
    })
    const hides = indexHideOperations({ map: { 0: [first], 1: [grouped] } })

    expect(hides.get('body-a')).toBe(first)
    expect(hides.get('body-b')).toBe(grouped)
  })

  // The fixtures have the following sources and purposes:
  //
  // - The six scalar cases transcribe the recorded output of the simulation test
  //   named beside each case.
  // - The homogeneous array cases are constructed to verify traversal of both
  //   serialized artifact-id shapes.
  // - The tag-identifier case is constructed to verify that an `artifact_id`
  //   field is not collected when the variant is not hideable.
  // - `ImportedGeometry` has no array form in `hide()`'s signature, so only its
  //   scalar shape is tested.
  describe('hide operation argument shapes', () => {
    it('reads a plane, whose id sits on the variant', () => {
      // tests/named_views_hide_plane/output/kcl-2.0/ops.snap
      const hideOp = hideOperationOf({
        type: 'Plane',
        artifact_id: 'plane-artifact',
      })

      expect(getHideOpByArtifactId([hideOp], 'plane-artifact')).toBe(hideOp)
    })

    it('reads a GD&T annotation, whose id sits on the variant', () => {
      // tests/named_views_hide_gdt/output/kcl-2.0/ops.snap
      const hideOp = hideOperationOf({
        type: 'GdtAnnotation',
        artifact_id: 'annotation-artifact',
      })

      expect(getHideOpByArtifactId([hideOp], 'annotation-artifact')).toBe(
        hideOp
      )
    })

    it('reads imported geometry, whose id sits on the variant', () => {
      // tests/named_views_hide_imported/output/kcl-2.0/ops.snap
      const hideOp = hideOperationOf({
        type: 'ImportedGeometry',
        artifact_id: 'imported-artifact',
      })

      expect(getHideOpByArtifactId([hideOp], 'imported-artifact')).toBe(hideOp)
    })

    it('reads a solid, whose id sits in a struct payload', () => {
      // tests/named_views_hide_extrude/output/kcl-2.0/ops.snap
      const hideOp = hideOperationOf({
        type: 'Solid',
        value: { artifactId: 'solid-artifact' },
      })

      expect(getHideOpByArtifactId([hideOp], 'solid-artifact')).toBe(hideOp)
    })

    it('reads a sketch, whose id sits in a struct payload', () => {
      // tests/named_views_hide_sketch/output/kcl-2.0/ops.snap
      const hideOp = hideOperationOf({
        type: 'Sketch',
        value: { artifactId: 'sketch-artifact' },
      })

      expect(getHideOpByArtifactId([hideOp], 'sketch-artifact')).toBe(hideOp)
    })

    it('reads a helix, whose id sits in a struct payload', () => {
      // tests/named_views_hide_helix/output/kcl-2.0/ops.snap
      const hideOp = hideOperationOf({
        type: 'Helix',
        value: { artifactId: 'helix-artifact' },
      })

      expect(getHideOpByArtifactId([hideOp], 'helix-artifact')).toBe(hideOp)
    })

    it('reads every element of homogeneous array arguments in either shape', () => {
      const planeHideOp = hideOperationOf({
        type: 'Array',
        value: [
          { type: 'Plane', artifact_id: 'plane-artifact-1' },
          { type: 'Plane', artifact_id: 'plane-artifact-2' },
        ],
      })
      const solidHideOp = hideOperationOf({
        type: 'Array',
        value: [
          { type: 'Solid', value: { artifactId: 'solid-artifact-1' } },
          { type: 'Solid', value: { artifactId: 'solid-artifact-2' } },
        ],
      })

      expect(getHideOpByArtifactId([planeHideOp], 'plane-artifact-1')).toBe(
        planeHideOp
      )
      expect(getHideOpByArtifactId([planeHideOp], 'plane-artifact-2')).toBe(
        planeHideOp
      )
      expect(getHideOpByArtifactId([solidHideOp], 'solid-artifact-1')).toBe(
        solidHideOp
      )
      expect(getHideOpByArtifactId([solidHideOp], 'solid-artifact-2')).toBe(
        solidHideOp
      )
    })

    it("does not treat a tag identifier's artifact id as a hidden artifact", () => {
      const hideOp = hideOperationOf({
        type: 'TagIdentifier',
        value: 'seg01',
        artifact_id: 'tagged-artifact',
      })

      expect(getHideOpByArtifactId([hideOp], 'tagged-artifact')).toBeUndefined()
    })
  })

  describe('operations filtering', () => {
    it('drops stdlib operations inside a user-defined function call', async () => {
      const operations = [
        stdlib('std1'),
        userCall('foo'),
        stdlib('std2'),
        stdlib('std3'),
        userReturn(),
        stdlib('std4'),
        stdlib('std5'),
      ]
      const actual = filterOperations(operations)
      expect(actual).toEqual([
        stdlib('std1'),
        userCall('foo'),
        stdlib('std4'),
        stdlib('std5'),
      ])
    })
    it('drops user-defined function calls that contain no stdlib operations', async () => {
      const operations = [
        stdlib('std1'),
        userCall('foo'),
        userReturn(),
        stdlib('std2'),
        userCall('bar'),
        userReturn(),
        stdlib('std3'),
      ]
      const actual = filterOperations(operations)
      expect(actual).toEqual([stdlib('std1'), stdlib('std2'), stdlib('std3')])
    })
    it('does not drop module instances that contain no operations', async () => {
      const operations = [
        stdlib('std1'),
        moduleBegin('foo'),
        stdlib('std2'),
        moduleBegin('bar'),
        stdlib('std3'),
      ]
      const actual = filterOperations(operations)
      expect(actual).toEqual([
        stdlib('std1'),
        moduleBegin('foo'),
        stdlib('std2'),
        moduleBegin('bar'),
        stdlib('std3'),
      ])
    })
    it('preserves user-defined function calls at the end of the list', async () => {
      const operations = [stdlib('std1'), userCall('foo')]
      const actual = filterOperations(operations)
      expect(actual).toEqual([stdlib('std1'), userCall('foo')])
    })
    it('drops all user-defined function return operations', async () => {
      // The returns allow us to group operations with the call, but we never
      // display the returns.
      const operations = [
        stdlib('std1'),
        userCall('foo'),
        stdlib('std2'),
        userReturn(),
        stdlib('std3'),
        stdlib('std4'),
        userCall('foo2'),
        stdlib('std5'),
        stdlib('std6'),
        userReturn(),
        stdlib('std7'),
      ]
      const actual = filterOperations(operations)
      expect(actual).toEqual([
        stdlib('std1'),
        userCall('foo'),
        stdlib('std3'),
        stdlib('std4'),
        userCall('foo2'),
        stdlib('std7'),
      ])
    })
    it('correctly filters with nested function calls', async () => {
      const operations = [
        stdlib('std1'),
        userCall('foo'),
        stdlib('std2'),
        userReturn(),
        stdlib('std3'),
        stdlib('std4'),
        userCall('foo2'),
        stdlib('std5'),
        userCall('foo3-nested'),
        stdlib('std6'),
        userReturn(),
        stdlib('std7'),
        userReturn(),
        stdlib('std8'),
      ]
      const actual = filterOperations(operations)
      expect(actual).toEqual([
        stdlib('std1'),
        userCall('foo'),
        stdlib('std3'),
        stdlib('std4'),
        userCall('foo2'),
        stdlib('std8'),
      ])
    })

    it('keeps sketch group parent and excludes sketch group internals', async () => {
      const operations = [
        sketchBlockBegin(0),
        stdlib('line'),
        stdlib('coincident'),
        sketchBlockEnd(),
      ]
      const actual = filterOperations(operations)
      expect(actual).toEqual([sketchBlockBegin(0)])
    })
  })

  function rangeOfText(fullCode: string, target: string): SourceRange {
    const start = fullCode.indexOf(target)
    if (start === -1) {
      throw new Error(`Could not find \`${target}\` in: ${fullCode}`)
    }
    return topLevelRange(start, start + target.length)
  }

  async function buildNodePath(
    code: string,
    target: string,
    instance: ModuleType
  ): Promise<NodePath> {
    const sourceRange = rangeOfText(code, target)
    const program = assertParse(code, instance)
    return (
      (await nodePathFromRange(program, sourceRange, instance)) ??
      defaultNodePath()
    )
  }

  it.each([
    [true, true],
    [true, false],
    [false, true],
  ])(
    'keeps circular pattern options (rotateDuplicates = %s, useOriginal = %s) when editing instances',
    async (rotateDuplicates, useOriginal) => {
      const { instance, rustContext, kclManager } =
        await buildTheWorldAndNoEngineConnection()
      const code = `@settings(kclVersion = 3.0)
rotateCopies = ${rotateDuplicates}
keepOriginal = ${useOriginal}
profile = sketch(on = XY) {
  circle(center = [5mm, 0mm], start = [6mm, 0mm])
}
body = extrude(region(point = [5mm, 0mm], sketch = profile), length = 2mm)
copies = patternCircular3d(body, instances = 3, axis = Z, center = [0mm, 0mm, 0mm], rotateDuplicates = rotateCopies, useOriginal = keepOriginal)`
      const ast = assertParse(code, instance)
      const { operations, artifactGraph } = await enginelessExecutor(
        ast,
        rustContext
      )
      const operation = getAllOperations(operations).find(
        (op) => op.type === 'StdLibCall' && op.name === 'patternCircular3d'
      )
      if (!operation) throw new Error('Missing circular pattern operation')
      const edit = await enterEditFlow({
        operation,
        code,
        ast,
        artifactGraph,
        rustContext,
      })
      if (isErr(edit)) throw edit
      if (edit.type !== 'Find and select command')
        throw new Error('Expected edit command')
      const defaults = edit.data
        .argDefaultValues as ModelingCommandSchema['Pattern Circular 3D']
      const instances = await stringToKclExpression('5', rustContext)
      if (isErr(instances) || 'errors' in instances)
        throw new Error('Invalid instance count')
      const result = await modelingCommandCodemods['Pattern Circular 3D'].run({
        ast,
        model: kclManager,
        wasmInstance: instance,
        args: { ...defaults, instances },
      })
      if (isErr(result)) throw result
      const output = recast(result.modifiedAst, instance)
      expect(output).toContain('instances = 5')
      expect(output).toContain(`rotateDuplicates = ${rotateDuplicates}`)
      expect(output).toContain(`useOriginal = ${useOriginal}`)
    }
  )

  it('reads linear pattern arguments from the current call after an appearance edit', async () => {
    const world = await buildTheWorldAndNoEngineConnection()
    const original = `@settings(defaultLengthUnit = mm, kclVersion = 3.0)
profile = sketch(on = XY) {
  circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
body = extrude(region(point = [0mm, 0mm], sketch = profile), length = 5mm)
copies = patternLinear3d(body, instances = 4, distance = 4cm / 2, axis = Y, useOriginal = true)`
    const { operations } = await enginelessExecutor(
      assertParse(original, world.instance),
      world.rustContext
    )
    const operation = getAllOperations(operations).find(
      (op) => op.type === 'StdLibCall' && op.name === 'patternLinear3d'
    )
    if (!operation) {
      throw new Error('Missing pattern operation')
    }

    // Appending Appearance can reuse an operation whose byte offsets predate formatting.
    const code =
      original
        .replace('copies =', '// pièces\ncopies =')
        .replace('body, instances', 'body,\n  instances')
        .replace('4, distance', '4,\n  distance') +
      '\nappearance(copies[1], color = "#00ffff")'
    const edit = await enterEditFlow({
      operation,
      code,
      ast: assertParse(code, world.instance),
      artifactGraph: new Map(),
      rustContext: world.rustContext,
    })
    if (isErr(edit)) {
      throw edit
    }
    if (edit.type !== 'Find and select command') {
      throw new Error('Expected edit command')
    }
    expect(edit.data.argDefaultValues).toMatchObject({
      instances: { valueText: '4' },
      distance: { valueText: '4cm / 2' },
      axis: 'Y',
      useOriginal: true,
    })
  })

  it.each([
    ['instances', '5'],
    ['distance', '6mm'],
  ] as const)(
    'keeps the linear pattern Use Original parameter when editing %s',
    async (field, text) => {
      const { instance, rustContext, kclManager } =
        await buildTheWorldAndNoEngineConnection()
      const code = `@settings(kclVersion = 3.0)
keepOriginal = false
profile = sketch(on = XY) {
  circle(center = [5mm, 0mm], start = [6mm, 0mm])
}
body = extrude(region(point = [5mm, 0mm], sketch = profile), length = 2mm)
copies = patternLinear3d(body, instances = 3, distance = 4mm, axis = Y, useOriginal = keepOriginal)`

      type Args = ModelingCommandSchema['Pattern Linear 3D']
      async function editPattern(code: string, changes: Partial<Args>) {
        const ast = assertParse(code, instance)
        const { operations, artifactGraph } = await enginelessExecutor(
          ast,
          rustContext
        )
        const operation = getAllOperations(operations).find(
          (op) => op.type === 'StdLibCall' && op.name === 'patternLinear3d'
        )
        if (!operation) throw new Error('Missing linear pattern operation')
        const edit = await enterEditFlow({
          operation,
          code,
          ast,
          artifactGraph,
          rustContext,
        })
        if (isErr(edit)) throw edit
        if (edit.type !== 'Find and select command')
          throw new Error('Expected edit command')
        const defaults = edit.data.argDefaultValues as Args
        const result = await modelingCommandCodemods['Pattern Linear 3D'].run({
          ast,
          model: kclManager,
          wasmInstance: instance,
          args: { ...defaults, ...changes },
        })
        if (isErr(result)) throw result
        const output = recast(result.modifiedAst, instance)
        if (isErr(output)) throw output
        return output
      }

      const value = await stringToKclExpression(text, rustContext)
      if (isErr(value) || 'errors' in value)
        throw new Error('Invalid pattern value')
      const edited = await editPattern(code, { [field]: value })
      expect(edited).toContain(`${field} = ${text}`)
      expect(edited).toContain('useOriginal = keepOriginal')

      const updated = edited.replace(
        'keepOriginal = false',
        'keepOriginal = true'
      )
      const overridden = await editPattern(updated, { useOriginal: false })
      expect(overridden).toContain('useOriginal = false')
    }
  )

  describe('tagged treatment edit flow', () => {
    it.each(['Fillet', 'Chamfer'] as const)(
      'edits a tagged %s with a downstream annotation',
      async (command) => {
        const world = await buildTheWorldAndNoEngineConnection()
        const name = command.toLowerCase()
        const parameter = command === 'Fillet' ? 'radius' : 'length'
        const code = `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  bottom = line(start = [0mm, 0mm], end = [30mm, 0mm])
  right = line(start = [30mm, 0mm], end = [30mm, 20mm])
  top = line(start = [30mm, 20mm], end = [0mm, 20mm])
  left = line(start = [0mm, 20mm], end = [0mm, 0mm])
}
region001 = region(point = [15mm, 10mm], sketch = profile)
body = extrude(region001, length = 12mm, tagEnd = $topCap)
chamfer001 = chamfer(body, edges = [{ sideFaces = [region001.tags.left, body.faces.topCap] }], length = 2mm)
${name}002 = ${name}(chamfer001, edges = [{ sideFaces = [region001.tags.right, body.faces.topCap] }], ${parameter} = 2mm, tag = $treatmentFace)
hide(profile)
gdt::annotation(faces = [treatmentFace], annotation = "yoyo", fontSize = 1.54mm)`
        const ast = assertParse(code, world.instance)
        const { operations } = await enginelessExecutor(ast, world.rustContext)
        const artifactGraph: ArtifactGraph = new Map()
        const operation = getAllOperations(operations).findLast(
          (op) => op.type === 'StdLibCall' && op.name === name
        )
        if (!operation) throw new Error('Missing treatment operation')
        const edit = await enterEditFlow({
          operation,
          code,
          artifactGraph,
          rustContext: world.rustContext,
        })
        if (isErr(edit)) throw edit
        if (edit.type !== 'Find and select command')
          throw new Error('Expected edit command')
        const defaults = edit.data
          .argDefaultValues as ModelingCommandSchema['Fillet']
        const size = await stringToKclExpression('1mm', world.rustContext)
        if (isErr(size) || 'errors' in size) throw new Error('Invalid size')
        const context = {
          ast,
          model: world.kclManager,
          wasmInstance: world.instance,
        }
        const result =
          command === 'Fillet'
            ? await modelingCommandCodemods.Fillet.run({
                ...context,
                args: { ...defaults, radius: size },
              })
            : await modelingCommandCodemods.Chamfer.run({
                ...context,
                args: { ...defaults, length: size },
              })
        if (isErr(result)) throw result
        const output = recast(result.modifiedAst, world.instance)
        if (isErr(output)) throw output
        const expectedCode = code.replace(
          `${parameter} = 2mm, tag = $treatmentFace`,
          `${parameter} = 1mm, tag = $treatmentFace`
        )
        expect(output).toBe(
          recast(assertParse(expectedCode, world.instance), world.instance)
        )
        await enginelessExecutor(result.modifiedAst, world.rustContext)
      }
    )
  })

  describe('tangent chain edit flow', () => {
    it.each([
      { override: {}, expected: 'active' },
      { override: { tangentChain: false }, expected: 'false' },
    ])(
      'edits the Fillet radius with tangentChain = $expected',
      async ({ override, expected }) => {
        const { instance, rustContext, kclManager } =
          await buildTheWorldAndNoEngineConnection()
        const code = `@settings(kclVersion = 3.0)
active = true
profile = sketch(on = XY) {
  bottom = line(start = [0mm, 0mm], end = [30mm, 0mm])
  right = line(start = [30mm, 0mm], end = [30mm, 20mm])
  top = line(start = [30mm, 20mm], end = [0mm, 20mm])
  left = line(start = [0mm, 20mm], end = [0mm, 0mm])
}
region001 = region(point = [15mm, 10mm], sketch = profile)
body = extrude(region001, length = 12mm, tagEnd = $topCap)
fillet002 = fillet(body, edges = [{ sideFaces = [region001.tags.right, body.faces.topCap] }], radius = 2mm, tangentChain = active)`
        const ast = assertParse(code, instance)
        const { operations, artifactGraph } = await enginelessExecutor(
          ast,
          rustContext
        )
        const operation = getAllOperations(operations).find(
          (op) => op.type === 'StdLibCall' && op.name === 'fillet'
        )
        if (!operation) throw new Error('Missing fillet operation')
        const edit = await enterEditFlow({
          operation,
          code,
          ast,
          artifactGraph,
          rustContext,
        })
        if (isErr(edit)) throw edit
        if (edit.type !== 'Find and select command')
          throw new Error('Expected edit command')
        const defaults = edit.data
          .argDefaultValues as ModelingCommandSchema['Fillet']
        const radius = await stringToKclExpression('1mm', rustContext)
        if (isErr(radius) || 'errors' in radius)
          throw new Error('Invalid radius')
        const result = await modelingCommandCodemods.Fillet.run({
          ast,
          model: kclManager,
          wasmInstance: instance,
          args: { ...defaults, radius, ...override },
        })
        if (isErr(result)) throw result
        const expectedCode = code.replace(
          'radius = 2mm, tangentChain = active',
          `radius = 1mm, tangentChain = ${expected}`
        )
        expect(recast(result.modifiedAst, instance)).toBe(
          recast(assertParse(expectedCode, instance), instance)
        )
      }
    )

    it.each(['fillet', 'chamfer'])(
      'restores evaluated booleans for %s',
      async (name) => {
        const { rustContext } = await buildTheWorldAndNoEngineConnection()
        const dimension = name === 'fillet' ? 'radius' : 'length'
        const code = `@settings(kclVersion = 3.0)\nchain = false\npart = ${name}(body, ${dimension} = 7, tangentChain = chain)`
        const operation = stdlib(name)
        if (operation.type !== 'StdLibCall')
          throw new Error('Expected stdlib call')
        operation.labeledArgs[dimension] = {
          value: { type: 'Number', value: 7, ty: { type: 'Any' } },
          sourceRange: rangeOfText(code, '7'),
        }
        for (const value of [false, true]) {
          operation.labeledArgs.tangentChain = {
            value: { type: 'Bool', value },
            sourceRange: rangeOfText(code, 'chain'),
          }
          const result = await enterEditFlow({
            operation,
            code,
            artifactGraph: new Map(),
            rustContext,
          })
          if (isErr(result)) throw result
          if (result.type !== 'Find and select command')
            throw new Error('Expected edit flow')
          expect(result.data.argDefaultValues?.tangentChain).toBe(value)
        }
      }
    )
  })

  it.each([
    ['ccw = leftHand', true],
    ['ccw = 1 < 2', true],
    ['ccw = false', false],
    ['', undefined],
  ] as const)('restores the helix direction with "%s"', async (arg, ccw) => {
    const { instance, rustContext } = await buildTheWorldAndNoEngineConnection()
    const code = `@settings(kclVersion = 3.0)
leftHand = true
coil = helix(axis = Z, radius = 5mm, length = 25mm, revolutions = 5, angleStart = 0deg, ${arg})`
    const { operations } = await enginelessExecutor(
      assertParse(code, instance),
      rustContext
    )
    const operation = getAllOperations(operations).find(
      (op) => op.type === 'StdLibCall' && op.name === 'helix'
    )
    if (!operation) throw new Error('Missing helix operation')
    const edit = await enterEditFlow({
      operation,
      code,
      artifactGraph: new Map(),
      rustContext,
    })
    expect(edit).toMatchObject({
      type: 'Find and select command',
      data: { argDefaultValues: { ccw } },
    })
  })

  describe('Extrude edit flow', () => {
    it('continues when selections cannot be retrieved', async () => {
      const { rustContext } = await buildTheWorldAndNoEngineConnection()
      const code =
        'extrude001 = extrude(region(point = [1, 1], sketch = s), length = 10, to = missingFace, direction = missingEdge)'
      const operation = stdlib('extrude')
      if (operation.type !== 'StdLibCall') {
        throw new Error('Expected operation to be a StdLibCall')
      }
      operation.unlabeledArg = {
        value: { type: 'Number', value: 0, ty: { type: 'Any' } },
        sourceRange: rangeOfText(code, 'region(point = [1, 1], sketch = s)'),
      }
      operation.labeledArgs = {
        length: {
          value: { type: 'Number', value: 10, ty: { type: 'Any' } },
          sourceRange: rangeOfText(code, '10'),
        },
        to: {
          value: {
            type: 'TagIdentifier',
            value: 'missingFace',
            artifact_id: 'missing-face-id',
          },
          sourceRange: rangeOfText(code, 'missingFace'),
        },
        direction: {
          value: { type: 'Object', value: {} },
          sourceRange: rangeOfText(code, 'missingEdge'),
        },
      }

      const result = await enterEditFlow({
        operation,
        code,
        artifactGraph: new Map(),
        rustContext,
      })
      if (isErr(result)) {
        throw result
      }
      if (result.type !== 'Find and select command') {
        throw new Error(`Expected edit flow event, got ${result.type}`)
      }

      const argDefaultValues = result.data.argDefaultValues as {
        sketches?: { graphSelections: unknown[]; otherSelections: unknown[] }
        to?: typeof EMPTY_SELECTIONS
        direction?: typeof EMPTY_SELECTIONS
        length?: { valueText: string }
      }
      expect(argDefaultValues.sketches).toEqual(EMPTY_SELECTIONS)
      expect(argDefaultValues.to).toEqual(EMPTY_SELECTIONS)
      expect(argDefaultValues.direction).toEqual(EMPTY_SELECTIONS)
      expect(argDefaultValues.length?.valueText).toBe('10')
    })

    it('preserves draftAngle in the command defaults', async () => {
      const { rustContext } = await buildTheWorldAndNoEngineConnection()
      const code =
        'extrude001 = extrude(profile001, length = 10, draftAngle = 45deg)'
      const operation = stdlib('extrude')
      if (operation.type !== 'StdLibCall') {
        throw new Error('Expected operation to be a StdLibCall')
      }
      operation.unlabeledArg = {
        value: {
          type: 'Sketch',
          value: { artifactId: 'path-id' },
        },
        sourceRange: rangeOfText(code, 'profile001'),
      }
      operation.labeledArgs = {
        length: {
          value: { type: 'Number', value: 10, ty: { type: 'Any' } },
          sourceRange: rangeOfText(code, '10'),
        },
        draftAngle: {
          value: { type: 'Number', value: 45, ty: { type: 'Any' } },
          sourceRange: rangeOfText(code, '45deg'),
        },
      }

      const result = await enterEditFlow({
        operation,
        code,
        artifactGraph: toArtifactGraph([pathArtifact('path-id')]),
        rustContext,
      })
      if (result instanceof Error) {
        throw result
      }
      if (result.type !== 'Find and select command') {
        throw new Error(`Expected edit flow event, got ${result.type}`)
      }

      const argDefaultValues = result.data.argDefaultValues as {
        draftAngle?: { valueText: string }
      }
      expect(result.data.name).toBe('Extrude')
      expect(argDefaultValues.draftAngle?.valueText).toBe('45deg')
    })

    it('preserves tagged segment direction in the command defaults', async () => {
      const { rustContext } = await buildTheWorldAndNoEngineConnection()
      const code =
        'extrude001 = extrude(profile001, length = 10, direction = seg01)'
      const operation = stdlib('extrude')
      if (operation.type !== 'StdLibCall') {
        throw new Error('Expected operation to be a StdLibCall')
      }
      operation.unlabeledArg = {
        value: {
          type: 'Sketch',
          value: { artifactId: 'path-id' },
        },
        sourceRange: rangeOfText(code, 'profile001'),
      }
      operation.labeledArgs = {
        length: {
          value: { type: 'Number', value: 10, ty: { type: 'Any' } },
          sourceRange: rangeOfText(code, '10'),
        },
        direction: {
          value: {
            type: 'TagIdentifier',
            value: 'seg01',
            artifact_id: 'segment-id',
          },
          sourceRange: rangeOfText(code, 'seg01'),
        },
      }

      const result = await enterEditFlow({
        operation,
        code,
        artifactGraph: toArtifactGraph([
          pathArtifact('path-id'),
          segmentArtifact('segment-id'),
        ]),
        rustContext,
      })
      if (result instanceof Error) {
        throw result
      }
      if (result.type !== 'Find and select command') {
        throw new Error(`Expected edit flow event, got ${result.type}`)
      }

      const argDefaultValues = result.data.argDefaultValues as {
        direction?: {
          graphSelections: Array<{
            entityRef?: { type: string; segment_id?: string }
          }>
        }
      }
      expect(result.data.name).toBe('Extrude')
      expect(
        argDefaultValues.direction?.graphSelections[0].entityRef?.segment_id
      ).toBe('segment-id')
    })

    it('preserves sweep edge profiles and direction in the command defaults', async () => {
      const { rustContext } = await buildTheWorldAndNoEngineConnection()
      const code =
        'surface001 = extrude(edge001, length = 5, direction = edge001, bodyType = SURFACE)'
      const operation = stdlib('extrude')
      if (operation.type !== 'StdLibCall') {
        throw new Error('Expected operation to be a StdLibCall')
      }
      operation.unlabeledArg = {
        value: {
          type: 'Uuid',
          value: 'edge-id',
        },
        sourceRange: rangeOfText(code, 'edge001'),
      }
      operation.labeledArgs = {
        length: {
          value: { type: 'Number', value: 5, ty: { type: 'Any' } },
          sourceRange: rangeOfText(code, '5'),
        },
        direction: {
          value: {
            type: 'Uuid',
            value: 'edge-id',
          },
          sourceRange: rangeOfText(code, 'direction = edge001'),
        },
        bodyType: {
          value: { type: 'String', value: 'SURFACE' },
          sourceRange: rangeOfText(code, 'SURFACE'),
        },
      }

      const segment = segmentArtifact('segment-id')
      segment.codeRef.pathToNode = [['body', '']]
      const result = await enterEditFlow({
        operation,
        code,
        artifactGraph: toArtifactGraph([
          pathArtifact('path-id'),
          segment,
          sweepArtifact('sweep-id', 'path-id'),
          sweepEdgeArtifact('edge-id', 'segment-id', 'sweep-id'),
        ]),
        rustContext,
      })
      if (result instanceof Error) {
        throw result
      }
      if (result.type !== 'Find and select command') {
        throw new Error(`Expected edit flow event, got ${result.type}`)
      }

      const argDefaultValues = result.data.argDefaultValues as {
        sketches?: {
          graphSelections: Array<{ artifact: Artifact }>
        }
        direction?: {
          graphSelections: Array<{ artifact: Artifact }>
        }
        bodyType?: string
      }
      expect(result.data.name).toBe('Extrude')
      expect(argDefaultValues.sketches?.graphSelections[0].artifact.id).toBe(
        'edge-id'
      )
      expect(argDefaultValues.direction?.graphSelections[0].artifact.id).toBe(
        'edge-id'
      )
      expect(argDefaultValues.bodyType).toBe('SURFACE')
    })
  })

  describe('Helix edit flow', () => {
    it.each([
      ['spindle', 'spindle'],
      ['vertical', 'vertical'],
      ['Z', 'Z'],
      ['spindle', 'Z'],
      ['Z', 'Y'],
    ] as const)(
      'edits the turn count with axis %s → %s',
      async (original, expected) => {
        const world = await buildTheWorldAndNoEngineConnection()
        const code = `@settings(defaultLengthUnit = mm, kclVersion = 3.0)
// Ø10 mm spring
vertical = Z
spindle = { origin = [14mm, 0mm, 0mm], direction = [0, 0, 1] }
coil = helix(axis = ${original}, radius = 5mm, length = 25mm, revolutions = 5, angleStart = 0deg)`
        const ast = assertParse(code, world.instance)
        const { operations } = await enginelessExecutor(ast, world.rustContext)
        const operation = getAllOperations(operations).find(
          (op) => op.type === 'StdLibCall' && op.name === 'helix'
        )
        if (!operation) throw new Error('Missing helix operation')
        const edit = await enterEditFlow({
          operation,
          code,
          artifactGraph: new Map(),
          rustContext: world.rustContext,
        })
        if (isErr(edit)) throw edit
        if (edit.type !== 'Find and select command')
          throw new Error('Expected edit command')
        const args = edit.data
          .argDefaultValues as ModelingCommandSchema['Helix']
        if (original === 'Z') expect(args.axis).toBe('Z')
        const revolutions = await stringToKclExpression('8', world.rustContext)
        if (isErr(revolutions) || 'errors' in revolutions)
          throw new Error('Invalid turn count')
        const result = await modelingCommandCodemods.Helix.run({
          ast,
          model: world.kclManager,
          wasmInstance: world.instance,
          args: {
            ...args,
            revolutions,
            axis: original === expected ? args.axis : expected,
          },
        })
        if (isErr(result)) throw result
        const output = recast(result.modifiedAst, world.instance)
        if (isErr(output)) throw output
        expect(output).toContain(`axis = ${expected},`)
        expect(output).toContain('revolutions = 8')
      }
    )
  })

  describe('Sweep edit flow', () => {
    it('continues when the path selection cannot be retrieved', async () => {
      const { rustContext } = await buildTheWorldAndNoEngineConnection()
      const code = 'sweep001 = sweep(profile001, path = missingPath)'
      const operation = stdlib('sweep')
      if (operation.type !== 'StdLibCall') {
        throw new Error('Expected operation to be a StdLibCall')
      }
      operation.unlabeledArg = {
        value: {
          type: 'Sketch',
          value: { artifactId: 'profile-path-id' },
        },
        sourceRange: rangeOfText(code, 'profile001'),
      }
      operation.labeledArgs = {
        path: {
          value: {
            type: 'Sketch',
            value: { artifactId: 'missing-path-id' },
          },
          sourceRange: rangeOfText(code, 'missingPath'),
        },
      }

      const result = await enterEditFlow({
        operation,
        code,
        artifactGraph: toArtifactGraph([pathArtifact('profile-path-id')]),
        rustContext,
      })
      if (isErr(result)) {
        throw result
      }
      if (result.type !== 'Find and select command') {
        throw new Error(`Expected edit flow event, got ${result.type}`)
      }

      const argDefaultValues = result.data.argDefaultValues as {
        path?: typeof EMPTY_SELECTIONS
      }
      expect(argDefaultValues.path).toEqual(EMPTY_SELECTIONS)
    })

    it('retrieves tagged cap profiles in the command defaults', async () => {
      const { rustContext } = await buildTheWorldAndNoEngineConnection()
      const code =
        'sweep001 = sweep(capEnd001, path = profile002, tolerance = 0.01mm, version = 2, translateProfileToPath = false, orientProfilePerpendicular = true)'
      const operation = stdlib('sweep')
      if (operation.type !== 'StdLibCall') {
        throw new Error('Expected operation to be a StdLibCall')
      }
      operation.unlabeledArg = {
        value: {
          type: 'TagIdentifier',
          value: 'capEnd001',
          artifact_id: 'cap-id',
        },
        sourceRange: rangeOfText(code, 'capEnd001'),
      }
      operation.labeledArgs = {
        path: {
          value: {
            type: 'Sketch',
            value: { artifactId: 'trajectory-path-id' },
          },
          sourceRange: rangeOfText(code, 'profile002'),
        },
        version: {
          value: {
            type: 'Number',
            value: 2,
            ty: { type: 'Any' },
          },
          sourceRange: rangeOfText(code, '2'),
        },
        tolerance: {
          value: {
            type: 'Number',
            value: 0.01,
            ty: { type: 'Any' },
          },
          sourceRange: rangeOfText(code, '0.01mm'),
        },
        translateProfileToPath: {
          value: {
            type: 'Bool',
            value: false,
          },
          sourceRange: rangeOfText(code, 'false'),
        },
        orientProfilePerpendicular: {
          value: {
            type: 'Bool',
            value: true,
          },
          sourceRange: rangeOfText(code, 'true'),
        },
      }

      const result = await enterEditFlow({
        operation,
        code,
        artifactGraph: toArtifactGraph([
          pathArtifact('source-path-id'),
          sweepArtifact('sweep-id', 'source-path-id'),
          capArtifact('cap-id', 'sweep-id'),
          pathArtifact('trajectory-path-id'),
        ]),
        rustContext,
      })
      if (result instanceof Error) {
        throw result
      }
      if (result.type !== 'Find and select command') {
        throw new Error(`Expected edit flow event, got ${result.type}`)
      }

      const argDefaultValues = result.data.argDefaultValues as {
        sketches?: { graphSelections: Array<{ artifact?: Artifact }> }
        path?: { graphSelections: Array<{ artifact?: Artifact }> }
        tolerance?: { valueText: string }
        version?: { valueText: string }
        translateProfileToPath?: boolean
        orientProfilePerpendicular?: boolean
      }
      expect(result.data.name).toBe('Sweep')
      expect(argDefaultValues.sketches?.graphSelections[0].artifact?.type).toBe(
        'cap'
      )
      expect(argDefaultValues.path?.graphSelections[0].artifact?.type).toBe(
        'path'
      )
      expect(argDefaultValues.tolerance?.valueText).toBe('0.01mm')
      expect(argDefaultValues.version?.valueText).toBe('2')
      expect(argDefaultValues.translateProfileToPath).toBe(false)
      expect(argDefaultValues.orientProfilePerpendicular).toBe(true)
    })
  })

  describe('Rotate edit flow', () => {
    it('enters edit flow for roll/pitch/yaw rotate without an axis', async () => {
      const { rustContext } = await buildTheWorldAndNoEngineConnection()
      const code =
        'rotate001 = rotate(extrude001, roll = 10deg, pitch = 20deg, yaw = 30deg)'
      const operation = stdlib('rotate')
      if (operation.type !== 'StdLibCall') {
        throw new Error('Expected operation to be a StdLibCall')
      }
      operation.unlabeledArg = {
        value: {
          type: 'Solid',
          value: { artifactId: 'sweep-id' },
        },
        sourceRange: rangeOfText(code, 'extrude001'),
      }
      operation.labeledArgs = {
        roll: {
          value: { type: 'Number', value: 10, ty: { type: 'Any' } },
          sourceRange: rangeOfText(code, '10deg'),
        },
        pitch: {
          value: { type: 'Number', value: 20, ty: { type: 'Any' } },
          sourceRange: rangeOfText(code, '20deg'),
        },
        yaw: {
          value: { type: 'Number', value: 30, ty: { type: 'Any' } },
          sourceRange: rangeOfText(code, '30deg'),
        },
      }

      const result = await enterEditFlow({
        operation,
        code,
        artifactGraph: toArtifactGraph([sweepArtifact('sweep-id', 'path-id')]),
        rustContext,
      })
      if (result instanceof Error) {
        throw result
      }
      if (result.type !== 'Find and select command') {
        throw new Error(`Expected edit flow event, got ${result.type}`)
      }

      const argDefaultValues = result.data.argDefaultValues as {
        axis?: string
        roll?: { valueText: string }
        pitch?: { valueText: string }
        yaw?: { valueText: string }
      }
      expect(result.data.name).toBe('Rotate')
      expect(argDefaultValues.axis).toBeUndefined()
      expect(argDefaultValues.roll?.valueText).toBe('10deg')
      expect(argDefaultValues.pitch?.valueText).toBe('20deg')
      expect(argDefaultValues.yaw?.valueText).toBe('30deg')
    })
  })

  it.each([
    ['[0, 0, 0]', ''],
    ['[3mm, 4mm, 0mm]', ', center = [3mm, 4mm, 0mm]'],
    ['pivot', ', center = pivot'],
  ])(
    'opens the circular pattern editor with center %s',
    async (expected, center) => {
      const { instance, rustContext } =
        await buildTheWorldAndNoEngineConnection()
      const code = `@settings(kclVersion = 3.0)
pivot = [2mm, 3mm, 0mm]
profile = sketch(on = XY) {
  circle(center = [5mm, 0mm], start = [6mm, 0mm])
}
body = extrude(region(point = [5mm, 0mm], sketch = profile), length = 2mm)
copies = patternCircular3d(body, axis = Z, instances = 3${center})`
      const ast = assertParse(code, instance)
      const { operations, artifactGraph } = await enginelessExecutor(
        ast,
        rustContext
      )
      const operation = getAllOperations(operations).find(
        (op) => op.type === 'StdLibCall' && op.name === 'patternCircular3d'
      )
      if (!operation) throw new Error('Missing circular pattern operation')

      const edit = await enterEditFlow({
        ast,
        operation,
        code,
        artifactGraph,
        rustContext,
      })
      if (isErr(edit)) throw edit
      expect(edit).toMatchObject({
        type: 'Find and select command',
        data: {
          name: 'Pattern Circular 3D',
          argDefaultValues: { center: { valueText: expected } },
        },
      })
    }
  )

  describe('GDT edit flow', () => {
    it.each([undefined, '0mm', '0.1mm'])(
      'opens Distance editing with tolerance %s',
      async (toleranceText) => {
        const { rustContext } = await buildTheWorldAndNoEngineConnection()
        const code = `gdt::distance(from = first, to = second${
          toleranceText === undefined ? '' : `, tolerance = ${toleranceText}`
        })`
        const operation = stdlib('gdt::distance')
        if (operation.type !== 'StdLibCall') {
          throw new Error('Expected operation to be a StdLibCall')
        }
        if (toleranceText !== undefined) {
          operation.labeledArgs = {
            tolerance: {
              value: {
                type: 'Number',
                value: parseFloat(toleranceText),
                ty: { type: 'Any' },
              },
              sourceRange: rangeOfText(code, toleranceText),
            },
          }
        }

        const result = await enterEditFlow({
          operation,
          code,
          artifactGraph: new Map(),
          rustContext,
        })
        if (isErr(result)) throw result
        if (result.type !== 'Find and select command') {
          throw new Error(`Expected edit flow event, got ${result.type}`)
        }
        const defaults = result.data
          .argDefaultValues as ModelingCommandSchema['GDT Distance']
        expect(result.data.name).toBe('GDT Distance')
        expect(defaults.tolerance?.valueText).toBe(toleranceText)
      }
    )

    it('preserves, adds, and clears Distance tolerance across edits', async () => {
      const { instance, rustContext, kclManager, engineCommandManager } =
        await buildTheWorldAndNoEngineConnection()
      const query = vi
        .spyOn(engineCommandManager, 'sendSceneCommand')
        .mockResolvedValue(null)
      onTestFinished(() => {
        query.mockRestore()
      })
      let code = 'annotation001 = gdt::distance(from = first, to = second)'
      const precision = await stringToKclExpression('3', rustContext)
      const framePosition = await stringToKclExpression('[0, 0]', rustContext, {
        allowArrays: true,
      })
      if (
        isErr(precision) ||
        'errors' in precision ||
        isErr(framePosition) ||
        'errors' in framePosition
      ) {
        throw new Error('Failed to parse Distance style')
      }

      for (const toleranceText of [undefined, '0.1mm', undefined, '0mm']) {
        const tolerance =
          toleranceText === undefined
            ? undefined
            : await stringToKclExpression(toleranceText, rustContext)
        if (tolerance && (isErr(tolerance) || 'errors' in tolerance)) {
          throw new Error('Failed to parse tolerance')
        }
        const result = await modelingCommandCodemods['GDT Distance'].run({
          ast: assertParse(code, instance),
          model: kclManager,
          wasmInstance: instance,
          args: {
            objects: { graphSelections: [], otherSelections: [] },
            nodeToEdit: [
              ['body', ''],
              [0, 'index'],
              ['declaration', 'VariableDeclaration'],
              ['init', 'VariableDeclarator'],
            ],
            precision,
            tolerance,
            framePosition,
            framePlane: 'YZ',
          },
        })
        if (isErr(result)) throw result
        const newCode = recast(result.modifiedAst, instance)
        if (isErr(newCode)) throw newCode
        const toleranceArg =
          toleranceText === undefined ? '' : `  tolerance = ${toleranceText},\n`
        expect(newCode).toBe(`annotation001 = gdt::distance(
  from = first,
  to = second,
${toleranceArg}  precision = 3,
  framePlane = YZ,
  framePosition = [0, 0],
)
`)
        code = newCode
      }
      expect(query).not.toHaveBeenCalled()
    })

    it.each(['gdt::straightness', 'gdt::distance'])(
      'recovers mixed UUID, tagged, and Face API edges in order for %s',
      async (operationName) => {
        const { rustContext } = await buildTheWorldAndNoEngineConnection()
        const code = `${operationName}(edges = edgeRefs, tolerance = 0.1mm)`
        const operation = stdlib(operationName)
        if (operation.type !== 'StdLibCall') {
          throw new Error('Expected operation to be a StdLibCall')
        }
        const uuidEdge = segmentArtifact('uuid-edge-id')
        const taggedEdge = segmentArtifact('tagged-edge-id')
        const sideA = segmentArtifact('side-a-id')
        const sideB = segmentArtifact('side-b-id')
        operation.labeledArgs = {
          edges: {
            value: {
              type: 'Array',
              value: [
                { type: 'Uuid', value: uuidEdge.id },
                {
                  type: 'Object',
                  value: {
                    sideFaces: {
                      type: 'Array',
                      value: [
                        {
                          type: 'TagIdentifier',
                          value: 'sideA',
                          artifact_id: sideA.id,
                        },
                        {
                          type: 'TagIdentifier',
                          value: 'sideB',
                          artifact_id: sideB.id,
                        },
                      ],
                    },
                    endFaces: {
                      type: 'Array',
                      value: [
                        {
                          type: 'TagIdentifier',
                          value: 'bound',
                          artifact_id: 'bound-id',
                        },
                      ],
                    },
                    index: { type: 'Number', value: 1, ty: { type: 'Any' } },
                  },
                },
                {
                  type: 'TagIdentifier',
                  value: 'taggedEdge',
                  artifact_id: taggedEdge.id,
                },
              ],
            },
            sourceRange: rangeOfText(code, 'edgeRefs'),
          },
          tolerance: {
            value: { type: 'Number', value: 0.1, ty: { type: 'Any' } },
            sourceRange: rangeOfText(code, '0.1mm'),
          },
        }

        const result = await enterEditFlow({
          operation,
          code,
          artifactGraph: toArtifactGraph([uuidEdge, taggedEdge, sideA, sideB]),
          rustContext,
        })
        if (isErr(result)) throw result
        if (result.type !== 'Find and select command') {
          throw new Error(`Expected edit flow event, got ${result.type}`)
        }
        const defaults = result.data.argDefaultValues as {
          objects?: Selections
        }
        expect(
          defaults.objects?.graphSelections.map(
            (selection) => selection.entityRef
          )
        ).toEqual([
          {
            type: 'segment',
            path_id: uuidEdge.pathId,
            segment_id: uuidEdge.id,
          },
          {
            type: 'edge',
            side_faces: [sideA.id, sideB.id],
            end_faces: ['bound-id'],
            index: 1,
          },
          {
            type: 'segment',
            path_id: taggedEdge.pathId,
            segment_id: taggedEdge.id,
          },
        ])
      }
    )

    it.each([false, true])(
      'recovers mixed Distance endpoints in order (Face API edge first: %s)',
      async (edgeFirst) => {
        const { rustContext } = await buildTheWorldAndNoEngineConnection()
        const code =
          'gdt::distance(from = first, to = second, tolerance = 0.1mm)'
        const operation = stdlib('gdt::distance')
        if (operation.type !== 'StdLibCall') {
          throw new Error('Expected operation to be a StdLibCall')
        }
        const face = capArtifact('cap-id', 'sweep-id')
        const path = pathArtifact('path-id')
        const sweep = sweepArtifact('sweep-id', 'path-id')
        const side = segmentArtifact('side-id')
        const faceValue: OpKclValue = { type: 'Face', artifact_id: face.id }
        const edgeValue: OpKclValue = {
          type: 'Object',
          value: {
            sideFaces: {
              type: 'Array',
              value: [
                { type: 'TagIdentifier', value: 'side', artifact_id: side.id },
                { type: 'TagIdentifier', value: 'cap', artifact_id: face.id },
              ],
            },
          },
        }
        operation.labeledArgs = {
          from: {
            value: edgeFirst ? edgeValue : faceValue,
            sourceRange: rangeOfText(code, 'first'),
          },
          to: {
            value: edgeFirst ? faceValue : edgeValue,
            sourceRange: rangeOfText(code, 'second'),
          },
          tolerance: {
            value: { type: 'Number', value: 0.1, ty: { type: 'Any' } },
            sourceRange: rangeOfText(code, '0.1mm'),
          },
        }

        const result = await enterEditFlow({
          operation,
          code,
          artifactGraph: toArtifactGraph([face, path, sweep, side]),
          rustContext,
        })
        if (isErr(result)) throw result
        if (result.type !== 'Find and select command') {
          throw new Error(`Expected edit flow event, got ${result.type}`)
        }
        const defaults = result.data.argDefaultValues as {
          objects?: Selections
        }
        const faceSelection = expect.objectContaining({ artifact: face })
        const edgeSelection = {
          entityRef: { type: 'edge', side_faces: [side.id, face.id] },
          codeRef: side.codeRef,
        }
        expect(defaults.objects?.graphSelections).toEqual(
          edgeFirst
            ? [edgeSelection, faceSelection]
            : [faceSelection, edgeSelection]
        )
      }
    )

    it('continues when geometry selections cannot be retrieved', async () => {
      const { rustContext } = await buildTheWorldAndNoEngineConnection()
      const code = 'gdt::straightness(faces = [missingFace], tolerance = 0.1mm)'
      const operation = stdlib('gdt::straightness')
      if (operation.type !== 'StdLibCall') {
        throw new Error('Expected operation to be a StdLibCall')
      }
      operation.labeledArgs = {
        faces: {
          value: {
            type: 'Array',
            value: [
              {
                type: 'TagIdentifier',
                value: 'missingFace',
                artifact_id: 'missing-face-id',
              },
            ],
          },
          sourceRange: rangeOfText(code, '[missingFace]'),
        },
        tolerance: {
          value: { type: 'Number', value: 0.1, ty: { type: 'Any' } },
          sourceRange: rangeOfText(code, '0.1mm'),
        },
      }

      const result = await enterEditFlow({
        operation,
        code,
        artifactGraph: new Map(),
        rustContext,
      })
      if (isErr(result)) {
        throw result
      }
      if (result.type !== 'Find and select command') {
        throw new Error(`Expected edit flow event, got ${result.type}`)
      }

      const argDefaultValues = result.data.argDefaultValues as {
        objects?: typeof EMPTY_SELECTIONS
      }
      expect(argDefaultValues.objects).toEqual(EMPTY_SELECTIONS)
    })

    it.each([
      {
        operationName: 'gdt::profile',
        commandName: 'GDT Profile',
        targetLabel: 'edges',
        targetExpression: '[edge001]',
        expectedProfileFunction: 'profile',
        expectedOperationLabel: 'Profile',
        targetValue: {
          type: 'Array',
          value: [{ type: 'Uuid', value: 'segment-id' }],
        } satisfies OpKclValue,
      },
      {
        operationName: 'gdt::profileLine',
        commandName: 'GDT Profile',
        targetLabel: 'edges',
        targetExpression: '[edge001]',
        expectedProfileFunction: 'profileLine',
        expectedOperationLabel: 'Profile Line',
        targetValue: {
          type: 'Array',
          value: [{ type: 'Uuid', value: 'segment-id' }],
        } satisfies OpKclValue,
      },
      {
        operationName: 'gdt::profileSurface',
        commandName: 'GDT Profile',
        targetLabel: 'faces',
        targetExpression: '[side]',
        expectedProfileFunction: 'profileSurface',
        expectedOperationLabel: 'Profile Surface',
        targetValue: {
          type: 'Array',
          value: [
            {
              type: 'TagIdentifier',
              value: 'side',
              artifact_id: 'segment-id',
            },
          ],
        } satisfies OpKclValue,
      },
      {
        operationName: 'gdt::perpendicularity',
        commandName: 'GDT Perpendicularity',
        targetLabel: 'faces',
        targetExpression: '[side]',
        targetValue: {
          type: 'Array',
          value: [
            {
              type: 'TagIdentifier',
              value: 'side',
              artifact_id: 'segment-id',
            },
          ],
        } satisfies OpKclValue,
      },
      {
        operationName: 'gdt::angularity',
        commandName: 'GDT Angularity',
        targetLabel: 'faces',
        targetExpression: '[side]',
        targetValue: {
          type: 'Array',
          value: [
            {
              type: 'TagIdentifier',
              value: 'side',
              artifact_id: 'segment-id',
            },
          ],
        } satisfies OpKclValue,
      },
      {
        operationName: 'gdt::concentricity',
        commandName: 'GDT Concentricity',
        targetLabel: 'faces',
        targetExpression: '[side]',
        targetValue: {
          type: 'Array',
          value: [
            {
              type: 'TagIdentifier',
              value: 'side',
              artifact_id: 'segment-id',
            },
          ],
        } satisfies OpKclValue,
      },
      {
        operationName: 'gdt::symmetry',
        commandName: 'GDT Symmetry',
        targetLabel: 'faces',
        targetExpression: '[side]',
        targetValue: {
          type: 'Array',
          value: [
            {
              type: 'TagIdentifier',
              value: 'side',
              artifact_id: 'segment-id',
            },
          ],
        } satisfies OpKclValue,
      },
      {
        operationName: 'gdt::runout',
        commandName: 'GDT Runout',
        targetLabel: 'faces',
        targetExpression: '[side]',
        targetValue: {
          type: 'Array',
          value: [
            {
              type: 'TagIdentifier',
              value: 'side',
              artifact_id: 'segment-id',
            },
          ],
        } satisfies OpKclValue,
      },
      {
        operationName: 'gdt::parallelism',
        commandName: 'GDT Parallelism',
        targetLabel: 'faces',
        targetExpression: '[side]',
        targetValue: {
          type: 'Array',
          value: [
            {
              type: 'TagIdentifier',
              value: 'side',
              artifact_id: 'segment-id',
            },
          ],
        } satisfies OpKclValue,
      },
    ])(
      'preserves variable-backed datums for $operationName',
      async ({
        operationName,
        commandName,
        targetLabel,
        targetExpression,
        expectedProfileFunction,
        expectedOperationLabel,
        targetValue,
      }) => {
        const { rustContext } = await buildTheWorldAndNoEngineConnection()
        const code = `datumRefs = ["A"]
edge001 = getCommonEdge(faces = [side, top])
${operationName}(${targetLabel} = ${targetExpression}, tolerance = 0.1mm, datums = datumRefs)`
        const datumRefsArgStart = code.lastIndexOf('datumRefs')
        const operation = stdlib(operationName)
        if (operation.type !== 'StdLibCall') {
          throw new Error('Expected operation to be a StdLibCall')
        }
        operation.labeledArgs = {
          [targetLabel]: {
            value: targetValue,
            sourceRange: rangeOfText(code, targetExpression),
          },
          tolerance: {
            value: { type: 'Number', value: 0.1, ty: { type: 'Any' } },
            sourceRange: rangeOfText(code, '0.1mm'),
          },
          datums: {
            value: {
              type: 'Array',
              value: [{ type: 'String', value: 'A' }],
            },
            sourceRange: topLevelRange(
              datumRefsArgStart,
              datumRefsArgStart + 'datumRefs'.length
            ),
          },
        }

        const result = await enterEditFlow({
          operation,
          code,
          artifactGraph: toArtifactGraph([segmentArtifact('segment-id')]),
          rustContext,
        })
        if (result instanceof Error) {
          throw result
        }
        if (result.type !== 'Find and select command') {
          throw new Error(`Expected edit flow event, got ${result.type}`)
        }

        const argDefaultValues = result.data.argDefaultValues as {
          datums?: { valueText: string }
          profileFunction?: string
        }
        expect(result.data.name).toBe(commandName)
        if (expectedOperationLabel) {
          expect(getOperationLabel(operation)).toBe(expectedOperationLabel)
        }
        if (expectedProfileFunction) {
          expect(argDefaultValues.profileFunction).toBe(expectedProfileFunction)
        }
        expect(argDefaultValues.datums?.valueText).toBe('datumRefs')
      }
    )

    // A note has no geometry selection, so it does not fit the parameterized
    // cases above (which all resolve faces/edges). Cover its edit flow on its own.
    it('enters edit flow for gdt::note', async () => {
      const { rustContext } = await buildTheWorldAndNoEngineConnection()
      const code = 'gdt::note(note = "Note on XY", framePlane = XZ)'
      const operation = stdlib('gdt::note')
      if (operation.type !== 'StdLibCall') {
        throw new Error('Expected operation to be a StdLibCall')
      }
      operation.labeledArgs = {
        note: {
          value: { type: 'String', value: 'Note on XY' },
          sourceRange: rangeOfText(code, '"Note on XY"'),
        },
        framePlane: {
          value: { type: 'String', value: 'XZ' },
          sourceRange: rangeOfText(code, 'XZ'),
        },
      }

      const result = await enterEditFlow({
        operation,
        code,
        artifactGraph: toArtifactGraph([]),
        rustContext,
      })
      if (result instanceof Error) {
        throw result
      }
      if (result.type !== 'Find and select command') {
        throw new Error(`Expected edit flow event, got ${result.type}`)
      }

      expect(result.data.name).toBe('GDT Note')
      expect(getOperationLabel(operation)).toBe('Note')
      const argDefaultValues = result.data.argDefaultValues as {
        note?: string
        framePlane?: string
      }
      expect(argDefaultValues.note).toBe('Note on XY')
      expect(argDefaultValues.framePlane).toBe('XZ')
    })

    async function editGdtText(
      name: string,
      arg: string,
      source: string,
      value: string
    ) {
      const { rustContext } = await buildTheWorldAndNoEngineConnection()
      const code = `${name}(${arg} = ${source}, fontSize = 2mm)`
      const operation = stdlib(name)
      if (operation.type !== 'StdLibCall') {
        throw new Error('Expected operation to be a StdLibCall')
      }
      operation.labeledArgs[arg] = {
        value: { type: 'String', value },
        sourceRange: rangeOfText(code, source),
      }
      return enterEditFlow({
        operation,
        code,
        artifactGraph: new Map(),
        rustContext,
      })
    }

    it.each([
      ['gdt::note', 'note', 'labelText', 'Label'],
      ['gdt::note', 'note', '"X" + "Y"', 'XY'],
      ['gdt::annotation', 'annotation', "'X' + 'Y'", 'XY'],
      ['gdt::datum', 'name', 'D', 'Z'],
    ])(
      'directs %s edits with %s = %s to the code editor',
      async (name, arg, source, value) => {
        const result = await editGdtText(name, arg, source, value)
        expect(result).toBeInstanceOf(Error)
        expect(result).toMatchObject({
          message: expect.stringContaining('code editor'),
        })
      }
    )

    it.each([`"part's size"`, `'3" datum'`, String.raw`'part\'s size'`])(
      'opens a note with the literal %s',
      async (source) => {
        const note = source.slice(1, -1)
        const result = await editGdtText('gdt::note', 'note', source, note)
        expect(result).toMatchObject({ data: { argDefaultValues: { note } } })
      }
    )
  })

  describe('Clone edit flow', () => {
    it('enters edit flow with the existing cloned object selection', async () => {
      const { instance, rustContext } =
        await buildTheWorldAndNoEngineConnection()
      const code = `extrude001 = extrude(profile001, length = 1)
clone001 = clone(extrude001)`
      const operation = stdlib('clone')
      if (operation.type !== 'StdLibCall') {
        throw new Error('Expected operation to be a StdLibCall')
      }
      operation.nodePath = await buildNodePath(
        code,
        'clone(extrude001)',
        instance
      )
      operation.unlabeledArg = {
        value: {
          type: 'Solid',
          value: { artifactId: 'source-sweep' },
        },
        sourceRange: rangeOfText(code, 'extrude001'),
      }

      const result = await enterEditFlow({
        operation,
        code,
        artifactGraph: toArtifactGraph([
          sweepArtifact('source-sweep', 'source-path'),
        ]),
        rustContext,
      })
      if (result instanceof Error) {
        throw result
      }
      if (result.type !== 'Find and select command') {
        throw new Error(`Expected edit flow event, got ${result.type}`)
      }

      const argDefaultValues = result.data.argDefaultValues as {
        objects?: { graphSelections: unknown[]; otherSelections: unknown[] }
        variableName?: string
        nodeToEdit?: unknown
      }
      expect(result.data.name).toBe('Clone')
      expect(argDefaultValues.objects?.graphSelections).toHaveLength(1)
      expect(argDefaultValues.objects?.otherSelections).toEqual([])
      expect(argDefaultValues.variableName).toBe('clone')
      expect(argDefaultValues.nodeToEdit).toEqual(
        pathToNodeFromRustNodePath(operation.nodePath)
      )
    })
  })

  describe('getOperationCalculatedDisplay', () => {
    it('shows known units on parameters and calculated dimensions', async () => {
      const { instance, rustContext, engineCommandManager } =
        await buildTheWorldAndNoEngineConnection()
      onTestFinished(() => {
        engineCommandManager.tearDown({
          route: 'user-requested',
          initiatedBy: 'client',
        })
      })
      const code = `@settings(defaultLengthUnit = mm, kclVersion = 3.0)
stockGauge = 0.5in
foilGauge = 0.5mm
pieces = 2
spacerDepth = stockGauge / pieces
tilt = 30deg
twist = 0.5rad`
      const { operations } = await enginelessExecutor(
        assertParse(code, instance),
        rustContext
      )
      const parameters = getAllOperations(operations).filter(
        (op) => op.type === 'VariableDeclaration'
      )
      expect(
        Object.fromEntries(
          parameters.map((op) => [
            op.name,
            getOperationCalculatedDisplay(op.value),
          ])
        )
      ).toMatchObject({
        stockGauge: '0.50000in',
        foilGauge: '0.50000mm',
        pieces: '2.0000',
        spacerDepth: '0.25000in',
        tilt: '30.000deg',
        twist: '0.50000rad',
      })
    })

    const red: OpKclValue = { type: 'Enum', enum_name: 'Color', variant: 'Red' }
    const green: OpKclValue = {
      type: 'Enum',
      enum_name: 'Color',
      variant: 'Green',
    }

    // An enum reaches this function whenever an enum-valued variable appears in
    // the feature tree: `getFeatureTreeValueDetail` passes a VariableDeclaration's
    // value through unchanged, and the Rust side already maps `KclValue::Enum` to
    // `OpKclValue::Enum`. Before this arm existed the switch fell through to
    // `default`, which returned the value's type, so the tree read "Enum".
    it.each([
      ['a variant as its qualified name', red, 'Color::Red'],
      [
        'every variant of an array',
        { type: 'Array', value: [red, green] },
        'Color::Red, Color::Green',
      ],
      [
        'a variant nested in an array of arrays',
        { type: 'Array', value: [{ type: 'Array', value: [green] }] },
        'Color::Green',
      ],
    ] as const)('renders %s', (_case, value, expected) => {
      expect(getOperationCalculatedDisplay(value as OpKclValue)).toBe(expected)
    })

    it('still falls back to the type name for a value it cannot render', () => {
      // Guards the arm above from being written as a catch-all: a type with no
      // case of its own must keep the old behaviour rather than crash.
      expect(
        getOperationCalculatedDisplay({ type: 'Uuid', value: 'abc' })
      ).toBe('Uuid')
    })
  })

  describe('view::named in the feature tree', () => {
    const namedView = stdlib('view::named')

    it('labels the operation and gives it its own icon', () => {
      expect(getOperationLabel(namedView)).toBe('Named View')
      expect(getOperationIcon(namedView)).toBe('namedView')
    })

    it('keeps the operation in the feature tree', () => {
      expect(filterOperations([namedView])).toEqual([namedView])
    })
  })

  describe('variable name of operations', () => {
    it('uses the inner sketch binding when a function declared in the outer sketch runs later', async () => {
      const { instance, rustContext } =
        await buildTheWorldAndNoEngineConnection()
      const code = `@settings(kclVersion = 3.0)
outer = sketch(on = XY) {
  fn makeInner() {
    inner = sketch(on = XZ) {
      marker = point(at = [3mm, 4mm])
    }
    return inner
  }
}
makeSketch = outer.makeInner
result = makeSketch()`
      const ast = assertParse(code, instance)
      const { operations } = await enginelessExecutor(ast, rustContext)
      const sketches = getAllOperations(operations).filter(
        (op) => op.type === 'GroupBegin' && op.group.type === 'SketchBlock'
      )
      expect(
        sketches.map((op) => getOperationVariableName(op, ast, instance))
      ).toEqual(['outer', 'inner'])
    })

    it('finds the sketch binding for a sketch group with a path inside a segment call', async () => {
      const instance = await loadAndInitialiseWasmInstance(WASM_PATH)
      const code = `@settings(kclVersion = "3.0")
profile = sketch(on = XY) {
  marker = point(at = [3mm, 4mm])
}`
      const op = {
        ...sketchBlockBegin(),
        nodePath: await buildNodePath(code, '3mm', instance),
      }
      expect(
        getOperationVariableName(op, assertParse(code, instance), instance)
      ).toBe('profile')
    })

    it('finds the variable name with simple assignment', async () => {
      const instance = await loadAndInitialiseWasmInstance(WASM_PATH)
      const op = stdlib('gdt::note')
      if (op.type !== 'StdLibCall') {
        throw new Error('Expected operation to be a StdLibCall')
      }
      const code = `myVar = gdt::note()`
      // Make the path match the code.
      op.nodePath = await buildNodePath(code, 'gdt::note()', instance)

      const program = assertParse(code, instance)
      const variableName = getOperationVariableName(op, program, instance)
      expect(variableName).toBe('myVar')
    })
    it('finds the variable name inside a function with simple assignment', async () => {
      const instance = await loadAndInitialiseWasmInstance(WASM_PATH)
      const op = stdlib('stdLibFn')
      if (op.type !== 'StdLibCall') {
        throw new Error('Expected operation to be a StdLibCall')
      }
      const code = `fn myFunc() {
  myVar = stdLibFn()
  return 0
}
`
      // Make the path match the code.
      op.nodePath = await buildNodePath(code, 'stdLibFn()', instance)

      const program = assertParse(code, instance)
      const variableName = getOperationVariableName(op, program, instance)
      expect(variableName).toBe('myVar')
    })
    it("finds the variable name when it's the last in a pipeline", async () => {
      const instance = await loadAndInitialiseWasmInstance(WASM_PATH)
      const op = stdlib('stdLibFn')
      if (op.type !== 'StdLibCall') {
        throw new Error('Expected operation to be a StdLibCall')
      }
      const code = `myVar = foo()
  |> stdLibFn()
`
      // Make the path match the code.
      op.nodePath = await buildNodePath(code, 'stdLibFn()', instance)

      const program = assertParse(code, instance)
      const variableName = getOperationVariableName(op, program, instance)
      expect(variableName).toBe('myVar')
    })
    it("finds nothing when it's not the last in a pipeline", async () => {
      const instance = await loadAndInitialiseWasmInstance(WASM_PATH)
      const op = stdlib('stdLibFn')
      if (op.type !== 'StdLibCall') {
        throw new Error('Expected operation to be a StdLibCall')
      }
      const code = `myVar = foo()
  |> stdLibFn()
  |> bar()
`
      // Make the path match the code.
      op.nodePath = await buildNodePath(code, 'stdLibFn()', instance)

      const program = assertParse(code, instance)
      const variableName = getOperationVariableName(op, program, instance)
      expect(variableName).toBeUndefined()
    })
    it('finds variable names for operations inside a sketch block', async () => {
      const instance = await loadAndInitialiseWasmInstance(WASM_PATH)
      const code = `sketch001 = sketch(on = YZ) {
  line1 = line(start = [var -13.64mm, var 7.86mm], end = [var 0mm, var 18.94mm])
  horizontalDistance([line1.end, ORIGIN]) == 0mm
  line2 = line(start = [var -12.18mm, var -3.65mm], end = [var -13.64mm, var 7.86mm])
  coincident([line2.end, line1.start])
  point2 = point(at = [var 7.65mm, var 18.08mm])
  point1 = point(at = [var 9.37mm, var 7.94mm])
  verticalDistance([point1, point2]) == 0mm
  circle1 = circle(start = [var 10.57mm, var 2.96mm], center = [var 10.49mm, var 0mm])
  arc1 = arc(start = [var 1.04mm, var -8.29mm], end = [var -3.62mm, var -5.28mm], center = [var -3.42mm, var -10.09mm])
  coincident([arc1.end, line2.start])
}
`
      const program = assertParse(code, instance)

      const cases = [
        {
          name: 'line',
          target:
            'line(start = [var -13.64mm, var 7.86mm], end = [var 0mm, var 18.94mm])',
          expected: 'line1',
        },
        {
          name: 'line',
          target:
            'line(start = [var -12.18mm, var -3.65mm], end = [var -13.64mm, var 7.86mm])',
          expected: 'line2',
        },
        {
          name: 'point',
          target: 'point(at = [var 7.65mm, var 18.08mm])',
          expected: 'point2',
        },
        {
          name: 'point',
          target: 'point(at = [var 9.37mm, var 7.94mm])',
          expected: 'point1',
        },
        {
          name: 'arc',
          target:
            'arc(start = [var 1.04mm, var -8.29mm], end = [var -3.62mm, var -5.28mm], center = [var -3.42mm, var -10.09mm])',
          expected: 'arc1',
        },
        {
          name: 'circle',
          target:
            'circle(start = [var 10.57mm, var 2.96mm], center = [var 10.49mm, var 0mm])',
          expected: 'circle1',
        },
      ] as const

      for (const testCase of cases) {
        const op = stdlib(testCase.name)
        if (op.type !== 'StdLibCall') {
          throw new Error('Expected operation to be a StdLibCall')
        }
        op.nodePath = await buildNodePath(code, testCase.target, instance)

        const variableName = getOperationVariableName(op, program, instance)
        expect(variableName).toBe(testCase.expected)
      }
    })
  })

  /**
   * We don't have helpers for VariableDeclaration type Operations in this file,
   * so these tests just generate nonsense operation lists, but the grouping function
   * is generic enough to prove out our use case in the app.
   */
  describe('groupOperationTypeStreaks', () => {
    it('groups StdLibCall streaks separated by one item and leaves short streaks ungrouped', () => {
      const ops = [
        stdlib('s1'),
        stdlib('s2'),
        stdlib('s3'),
        // separator of a different type
        userCall('sep1'),
        // a longer streak that exceeds the min
        stdlib('s4'),
        stdlib('s5'),
        stdlib('s6'),
        stdlib('s7'),
        // another separator
        userCall('sep2'),
        // short streak under the minimum
        stdlib('s8'),
        stdlib('s9'),
      ]

      const actual = groupOperationTypeStreaks(ops, ['StdLibCall'], 3)

      expect(actual).toEqual([
        [stdlib('s1'), stdlib('s2'), stdlib('s3')],
        userCall('sep1'),
        [stdlib('s4'), stdlib('s5'), stdlib('s6'), stdlib('s7')],
        userCall('sep2'),
        stdlib('s8'),
        stdlib('s9'),
      ])
    })

    it('groups multiple operation types when listed in typesToGroup', () => {
      const ops = [
        // GroupBegin streak
        userCall('a'),
        userCall('b'),
        // StdLibCall streak
        stdlib('s1'),
        stdlib('s2'),
        // Module instance GroupBegin streak
        moduleBegin('m1'),
        moduleBegin('m2'),
        // separator not included in grouping
        userReturn(),
        // trailing single stdlib (below minLength of 2 if separated)
        stdlib('s3'),
      ]

      const actual = groupOperationTypeStreaks(
        ops,
        ['GroupBegin', 'StdLibCall', 'ModuleInstance'],
        2
      )

      expect(actual).toEqual([
        [userCall('a'), userCall('b')],
        [stdlib('s1'), stdlib('s2')],
        [moduleBegin('m1'), moduleBegin('m2')],
        userReturn(),
        stdlib('s3'),
      ])
    })
  })

  describe('groupNestedOperations', () => {
    it('groups contiguous operations from the same sketch block', () => {
      const allOps = [
        stdlib('offsetPlane'),
        sketchBlockBegin(1),
        stdlib('horizontal'),
        stdlib('vertical'),
        stdlib('coincident'),
        sketchBlockEnd(),
        stdlib('extrude'),
      ]
      const ops = groupOperationTypeStreaks(filterOperations(allOps), [
        'VariableDeclaration',
      ])

      const actual = groupNestedOperations(
        ops,
        allOps,
        (groupBegin) => groupBegin.group.type === 'SketchBlock'
      )

      expect(actual).toEqual([
        stdlib('offsetPlane'),
        [
          sketchBlockBegin(1),
          stdlib('horizontal'),
          stdlib('vertical'),
          stdlib('coincident'),
          sketchBlockEnd(),
        ],
        stdlib('extrude'),
      ])
    })

    it('keeps separate sketch blocks separate', () => {
      const allOps = [
        sketchBlockBegin(1),
        stdlib('horizontal'),
        stdlib('vertical'),
        sketchBlockEnd(),
        stdlib('offsetPlane'),
        sketchBlockBegin(2),
        stdlib('coincident'),
        sketchBlockEnd(),
        stdlib('extrude'),
      ]
      const ops = groupOperationTypeStreaks(filterOperations(allOps), [
        'VariableDeclaration',
      ])

      const actual = groupNestedOperations(
        ops,
        allOps,
        (groupBegin) => groupBegin.group.type === 'SketchBlock'
      )

      expect(actual).toEqual([
        [
          sketchBlockBegin(1),
          stdlib('horizontal'),
          stdlib('vertical'),
          sketchBlockEnd(),
        ],
        stdlib('offsetPlane'),
        [sketchBlockBegin(2), stdlib('coincident'), sketchBlockEnd()],
        stdlib('extrude'),
      ])
    })

    it('does not merge pre-grouped operation streaks into sketch block groups', () => {
      const allOps = [
        sketchBlockBegin(1),
        stdlib('horizontal'),
        stdlib('vertical'),
        sketchBlockEnd(),
      ]
      const ops = [[stdlib('a'), stdlib('b')], sketchBlockBegin(1)]

      const actual = groupNestedOperations(
        ops,
        allOps,
        (groupBegin) => groupBegin.group.type === 'SketchBlock'
      )

      expect(actual).toEqual([
        [stdlib('a'), stdlib('b')],
        [
          sketchBlockBegin(1),
          stdlib('horizontal'),
          stdlib('vertical'),
          sketchBlockEnd(),
        ],
      ])
    })
    it('can group any GroupBegin type with a predicate', () => {
      const allOps = [
        userCall('foo'),
        stdlib('inside'),
        userReturn(),
        stdlib('outside'),
      ]
      const ops = filterOperations(allOps)

      const actual = groupNestedOperations(
        ops,
        allOps,
        (groupBegin) => groupBegin.group.type === 'FunctionCall'
      )

      expect(actual).toEqual([
        [userCall('foo'), stdlib('inside'), userReturn()],
        stdlib('outside'),
      ])
    })
  })
})
