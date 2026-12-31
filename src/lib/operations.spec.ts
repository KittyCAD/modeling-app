import { join } from 'path'
import type { NodePath } from '@rust/kcl-lib/bindings/NodePath'
import type { OpKclValue } from '@rust/kcl-lib/bindings/Operation'
import type { Operation } from '@rust/kcl-lib/bindings/Operation'
import { defaultSourceRange } from '@src/lang/sourceRange'
import { topLevelRange } from '@src/lang/util'
import { loadAndInitialiseWasmInstance } from '@src/lang/wasmUtilsNode'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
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
import { enginelessExecutor, getKclCommandValue } from '@src/lib/testHelpers'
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
  async function loadFunctionCall(code: string) {
    const world = await buildTheWorldAndNoEngineConnection()
    const { kclManager, rustContext, instance } = world
    const path = kclManager.path
    onTestFinished(() => {
      kclManager.path = path
      vi.restoreAllMocks()
      world.engineCommandManager.tearDown({
        route: 'user-requested',
        initiatedBy: 'client',
      })
    })
    const ast = assertParse(code, instance)
    const executed = await enginelessExecutor(ast, rustContext)
    const operation = getAllOperations(executed.operations).find(
      isFunctionCallOperation
    )
    if (!operation) throw new Error('Expected a function call')
    kclManager.adoptExecution(code, ast, executed)
    const source = vi.spyOn(kclManager, 'code', 'get').mockReturnValue(code)
    let mode = 'idle'
    vi.spyOn(kclManager, 'modelingState', 'get').mockReturnValue({
      matches: (value: unknown) => value === mode,
    } as unknown as typeof kclManager.modelingState)
    return {
      world,
      operation,
      source,
      path,
      setMode: (next: string) => {
        mode = next
      },
    }
  }

  it('does not save a validated edit without an owning editor', async () => {
    const source = `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn post(height) { return height }
pillar = post(height = 10mm)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const height = await getKclCommandValue(
      '20mm',
      world.instance,
      world.rustContext
    )
    const values = { argument0: height }
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: values,
      })
    ).toBeUndefined()
    const undoDepth = world.kclManager.undoDepth.value
    expect(await runCommand(edit.command, values)).toEqual(
      new Error('Function call editing is unavailable in this view.')
    )
    expect(world.kclManager.code).toBe(source)
    expect(world.kclManager.undoDepth.value).toBe(undoDepth)
  })

  it('keeps experimental expressions valid while editing another field', async () => {
    const { world, operation } =
      await loadFunctionCall(`@settings(kclVersion = 3.0, experimentalFeatures = allow)
@(feature_tree = true)
fn post(height, doubled) { return if doubled { height * 2 } else { height } }
pillar = post(height = 10mm as originalHeight, doubled = false)`)
    const { kclManager, rustContext } = world
    const edit = await prepareToEditFunctionCall({ operation, kclManager })
    if (isErr(edit)) throw edit
    const values = await resolveArguments(
      { selectedCommand: edit.command, argumentsToSubmit: {} },
      { ...edit.argDefaultValues, argument1: 'true' },
      rustContext,
      kclManager.ast
    )
    if (isErr(values)) throw values
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: values,
      })
    ).toBeUndefined()
  })

  it.each(['3 + (4 * 3 /* note */)', '3 + (4 * 3 // note\n)'])(
    'keeps grouped expression %s while editing another field',
    async (height) => {
      const source = `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn post(height, by) { return height + by }
pillar = post(height = ${height}, by = 1)`
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      expect(edit.argDefaultValues.argument0).toBe(height)
      const values = await resolveArguments(
        { selectedCommand: edit.command, argumentsToSubmit: {} },
        { ...edit.argDefaultValues, argument1: '2' },
        world.rustContext,
        world.kclManager.ast
      )
      if (isErr(values)) throw values
      expect(
        await edit.command.reviewValidation?.({
          ...world.commandBarActor.getSnapshot().context,
          argumentsToSubmit: values,
        })
      ).toBeUndefined()
      const replaced = await resolveArguments(
        { selectedCommand: edit.command, argumentsToSubmit: {} },
        { argument0: '12', argument1: '1' },
        world.rustContext,
        world.kclManager.ast
      )
      if (isErr(replaced)) throw replaced
      expect(
        await edit.command.reviewValidation?.({
          ...world.commandBarActor.getSnapshot().context,
          argumentsToSubmit: replaced,
        })
      ).toBeUndefined()
    }
  )

  it('parses a KCL 4 argument without executing it outside its call scope', async () => {
    const { world, operation } =
      await loadFunctionCall(`@settings(kclVersion = "4.0-preview", experimentalFeatures = allow)
@(feature_tree = false)
fn rating(body: Block) { return 2 }
@(feature_tree = true)
fn post(height) { return height }
score = post(height = rating() {})`)
    const { kclManager, rustContext } = world
    const edit = await prepareToEditFunctionCall({ operation, kclManager })
    if (isErr(edit)) throw edit
    const height = edit.command.args?.argument0
    if (height?.inputType !== 'kcl') throw new Error('Expected a KCL field')
    expect(edit.argDefaultValues.argument0).toBe('rating() {}')
    const evaluate = vi.spyOn(rustContext, 'evaluateExpression')
    const value = await getCalculatedKclExpressionValue(
      'rating() {}',
      rustContext,
      height
    )
    expect(value).toMatchObject({ astNode: { type: 'CallExpressionKw' } })
    const submitted = await resolveArguments(
      { selectedCommand: edit.command, argumentsToSubmit: {} },
      { argument0: 'rating() {} ' },
      rustContext,
      kclManager.ast
    )
    expect(submitted).toMatchObject({ argument0: { valueText: 'rating() {}' } })
    expect(evaluate).not.toHaveBeenCalled()
  })

  it('does not edit a shared call inside a wrapper from just one row', async () => {
    const { world, operation } =
      await loadFunctionCall(`@settings(kclVersion = 3.0)
@(feature_tree = true)
fn post(height) { return height }
@(feature_tree = false)
fn wrapper(@h) { return post(height = h) }
a = wrapper(10mm)
b = wrapper(20mm)`)
    const result = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    expect(result).toMatchObject({
      message: expect.stringContaining('multiple'),
    })
  })

  it('directs a single call inside a function body to the code editor', async () => {
    const { world, operation } =
      await loadFunctionCall(`@settings(kclVersion = 3.0)
@(feature_tree = true)
fn post(height) { return height }
@(feature_tree = false)
fn wrapper() { return post(height = 10mm) }
result = wrapper()`)
    expect(
      await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
    ).toMatchObject({
      message: expect.stringContaining('inside function bodies'),
    })
  })

  it('rejects a shared call when one execution is hidden from the feature tree', async () => {
    const { world, operation } =
      await loadFunctionCall(`@settings(kclVersion = 3.0)
@(feature_tree = true)
fn visible(height) { return height }
@(feature_tree = false)
fn hidden(height) { return height }
@(feature_tree = false)
fn wrapper(f) { return f(height = 10mm) }
a = wrapper(f = visible)
b = wrapper(f = hidden)`)
    const { kclManager } = world
    expect(
      getAllOperations(kclManager.lastSuccessfulOperations).filter(
        isFunctionCallOperation
      )
    ).toHaveLength(1)
    expect(
      await prepareToEditFunctionCall({ operation, kclManager })
    ).toMatchObject({
      message: expect.stringContaining('inside function bodies'),
    })
  })

  it('rejects a shared call even when the edit would hide its second execution', async () => {
    const { world, operation } =
      await loadFunctionCall(`@settings(kclVersion = 3.0)
@(feature_tree = true)
fn visible(height) { size = height * 2
return size }
@(feature_tree = false)
fn hidden(height) { return height }
@(feature_tree = false)
fn wrapper(f) { return f(height = 10mm) }
a = wrapper(f = visible)
b = if a == 20mm { wrapper(f = hidden) } else { 42mm }`)
    const { kclManager } = world
    expect(
      getAllOperations(kclManager.lastSuccessfulOperations).filter(
        isFunctionCallOperation
      )
    ).toHaveLength(1)
    expect(
      await prepareToEditFunctionCall({ operation, kclManager })
    ).toMatchObject({
      message: expect.stringContaining('inside function bodies'),
    })
    expect(kclManager.code).toContain('height = 10mm')
  })

  it('rejects a shared call when the other execution calls the standard library', async () => {
    const code = `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn twice(@x) { return x * 2 }
@(feature_tree = false)
fn wrapper(f) { return f(10) }
a = wrapper(f = twice)
b = wrapper(f = abs)`
    const { world, operation } = await loadFunctionCall(code)
    const { kclManager } = world
    expect(
      getAllOperations(kclManager.lastSuccessfulOperations).filter(
        isFunctionCallOperation
      )
    ).toHaveLength(1)
    expect(
      await prepareToEditFunctionCall({ operation, kclManager })
    ).toMatchObject({
      message: expect.stringContaining('inside function bodies'),
    })
    expect(kclManager.code).toBe(code)
  })

  it('directs a single map callback to the code editor', async () => {
    const { world, operation } =
      await loadFunctionCall(`@settings(kclVersion = 3.0)
@(feature_tree = true)
fn post(@height) {
  doubled = height * 2
  return doubled
}
heights = map([10mm], f = post)`)
    const result = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    expect(result).toMatchObject({
      message: expect.stringContaining('callback'),
    })
  })

  it('directs a call with repeated shorthand arguments to the code editor', async () => {
    const source = `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn makePost(height, doubled? = false, caption? = "a") {
  length = height * 2
  return length
}
height = 10mm
post = makePost(height, height, doubled = false, caption = "a")`
    const { world, operation } = await loadFunctionCall(source)
    expect(
      await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
    ).toMatchObject({
      message: expect.stringContaining('supplies height more than once'),
    })
    expect(world.kclManager.code).toBe(source)
  })

  it.each([
    ['@body: Block', 'post(height) {}'],
    ['@values: [number; 2]', 'post(height, 3, 4)'],
  ])('keeps shorthand editable alongside %s', async (input, call) => {
    const { world, operation } =
      await loadFunctionCall(`@settings(kclVersion = "4.0-preview", experimentalFeatures = allow)
@(feature_tree = true)
fn post(${input}, height) { return height }
height = 10mm
answer = ${call}`)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    expect(edit.argDefaultValues).toEqual({ argument0: 'height' })
    expect(edit.command.args?.argument0.displayName).toBe('height')
    const height = await getKclCommandValue(
      '20mm',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: height },
      })
    ).toBeUndefined()
  })

  it('keeps a qualified input separate from shorthand after formatting leaves cached ranges behind', async () => {
    const code = `@settings(kclVersion = 3.0, experimentalFeatures = allow)
import "std::math"
@(feature_tree = true)
fn plus(@x, PI, input) { return x + PI + input }
sum = plus(math::PI, PI, input = 2 + 3)`
    const { world, operation, source } = await loadFunctionCall(code)
    const { kclManager } = world
    const formatted = code.replace(
      'plus(math::PI, PI, input = 2 + 3)',
      '  plus( math::PI, PI, input=2+3)'
    )
    source.mockReturnValue(formatted)
    kclManager.lastSuccessfulCode = formatted
    const edit = await prepareToEditFunctionCall({ operation, kclManager })
    if (isErr(edit)) throw edit
    expect(Object.values(edit.argDefaultValues)).toEqual([
      'math::PI',
      'PI',
      '2+3',
    ])
    expect(edit.command.args?.argument0.displayName).toBe('Unlabeled input')
    expect(edit.command.args?.argument2.displayName).toBe('input')
  })

  it('finds an unlabeled input after shorthand when older operations omit its position', async () => {
    const { world, operation } =
      await loadFunctionCall(`@settings(kclVersion = 3.0)
@(feature_tree = true)
fn increment(@x, by) { return x + by }
by = 2
answer = increment(by, 10)`)
    const { kclManager } = world
    if (
      operation.type !== 'GroupBegin' ||
      operation.group.type !== 'FunctionCall'
    )
      throw new Error('Expected a function call')
    expect(operation.group.inputIndex).toBe(1)
    delete operation.group.inputIndex
    const edit = await prepareToEditFunctionCall({ operation, kclManager })
    if (isErr(edit)) throw edit
    expect(Object.values(edit.argDefaultValues)).toEqual(['by', '10'])
    expect(edit.command.args?.argument0.displayName).toBe('by')
    expect(edit.command.args?.argument1.displayName).toBe('Unlabeled input')
  })

  it.each([0, undefined])(
    'keeps the first unlabeled input after formatting with position %s',
    async (inputIndex) => {
      const code = `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn increment(@x, by) { return x + by }
by = 2
answer = increment(    10, by)`
      const { world, operation, source } = await loadFunctionCall(code)
      const { kclManager } = world
      if (
        operation.type !== 'GroupBegin' ||
        operation.group.type !== 'FunctionCall'
      )
        throw new Error('Expected a function call')
      operation.group.inputIndex = inputIndex
      const formatted = code.replace(
        'increment(    10, by)',
        'increment(10, by)'
      )
      source.mockReturnValue(formatted)
      kclManager.lastSuccessfulCode = formatted
      const edit = await prepareToEditFunctionCall({ operation, kclManager })
      if (isErr(edit)) throw edit
      expect(Object.values(edit.argDefaultValues)).toEqual(['10', 'by'])
      expect(edit.command.args?.argument0.displayName).toBe('Unlabeled input')
    }
  )

  it('keeps the explicit input when by is provided', async () => {
    const { world, operation } =
      await loadFunctionCall(`@settings(kclVersion = 3.0)
@(feature_tree = true)
fn increment(@x, by? = 1) { return x + by }
by = 20
answer = 5 |> increment(10)`)
    const { kclManager, instance, rustContext } = world
    const edit = await prepareToEditFunctionCall({ operation, kclManager })
    if (isErr(edit)) throw edit
    const key = Object.keys(edit.argDefaultValues)[0]
    const review = async (input: string) =>
      edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: {
          [key]: await getKclCommandValue(input, instance, rustContext),
        },
      })
    expect(await review('by + 1')).toBeUndefined()
    expect(await review('by')).toMatchObject({
      message: expect.stringContaining('same arguments'),
    })
  })

  it('rejects a piped input that duplicates an existing shorthand argument', async () => {
    const { world, operation } =
      await loadFunctionCall(`@settings(kclVersion = 3.0)
@(feature_tree = true)
fn myDiff(@x, by) { return x - by }
by = 2
answer = 5 |> myDiff(10, by)`)
    const { kclManager, instance, rustContext } = world
    const edit = await prepareToEditFunctionCall({ operation, kclManager })
    if (isErr(edit)) throw edit
    const by = await getKclCommandValue('by', instance, rustContext)
    const error = await edit.command.reviewValidation?.({
      ...world.commandBarActor.getSnapshot().context,
      argumentsToSubmit: { argument0: by, argument1: by },
    })
    expect(error).toMatchObject({
      message: expect.stringContaining('supplied twice'),
    })
  })

  it('ignores duplicate shorthand in an unrelated call while validating an edit', async () => {
    const { world, operation } =
      await loadFunctionCall(`@settings(kclVersion = 3.0)
@(feature_tree = false)
fn other(width) { return width }
width = 2
b = other(width, width)
@(feature_tree = true)
fn post(height) { return height * 2 }
a = post(height = 10)`)
    const { kclManager, instance, rustContext } = world
    const edit = await prepareToEditFunctionCall({ operation, kclManager })
    if (isErr(edit)) throw edit
    const height = await getKclCommandValue('20', instance, rustContext)
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: height },
      })
    ).toBeUndefined()
  })

  it('ignores an unchanged nested call while checking newly entered expressions', async () => {
    const { world, operation } =
      await loadFunctionCall(`@settings(kclVersion = 3.0)
@(feature_tree = false)
fn other(width) { return [width, width] }
width = 2
@(feature_tree = true)
fn post(sizes, height) { return height + sizes[0] }
a = post(sizes = other(width, width), height = 10)`)
    const { kclManager, instance, rustContext } = world
    const edit = await prepareToEditFunctionCall({ operation, kclManager })
    if (isErr(edit)) throw edit
    expect(edit.argDefaultValues).toEqual({ argument0: '10' })
    const height = await getKclCommandValue('20', instance, rustContext)
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: height },
      })
    ).toBeUndefined()
  })

  it('skips an omitted optional argument named constructor', async () => {
    const { world, operation } =
      await loadFunctionCall(`@settings(kclVersion = 3.0)
@(feature_tree = true)
fn post(height, constructor? = 5) { return height }
@(feature_tree = false)
fn nothing(value?) { return value }
answer = post(height = 10, constructor = nothing())`)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    expect(edit.argDefaultValues).toEqual({ argument0: '10' })
  })

  it('rejects a draft that relies on estimated geometry measurements', async () => {
    const source = `@settings(kclVersion = 3.0)
base = sketch(on = YZ) {
  circle1 = circle(center = [0mm, 0mm], start = [5mm, 0mm])
}
profile = region(segments = [base.circle1])
body = extrude(profile, length = 10mm)
p = planeOf(body, face = END)
@(feature_tree = true)
fn post(height) { return height }
answer = post(height = 10mm)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const height = await getKclCommandValue(
      'if p.origin[2] > 0mm { [1, 2] } else { 20mm }',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: height },
      })
    ).toMatchObject({
      message: expect.stringContaining('geometry measurements are estimated'),
    })
  })

  it('names an unrelated union that prevents whole-file validation', async () => {
    const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  circleA = circle(center = [0mm, 0mm], start = [2mm, 0mm])
  circleB = circle(center = [8mm, 0mm], start = [10mm, 0mm])
}
left = extrude(region(segments = [base.circleA]), length = 5mm)
right = extrude(region(segments = [base.circleB]), length = 5mm)
combined = union([left, right])
@(feature_tree = true)
fn post(height) { return height }
answer = post(height = 10mm)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const height = await getKclCommandValue(
      '20mm',
      world.instance,
      world.rustContext
    )
    const error = await edit.command.reviewValidation?.({
      ...world.commandBarActor.getSnapshot().context,
      argumentsToSubmit: { argument0: height },
    })
    expect(error?.message).toContain('`union`')
    expect(error?.message).toContain('line 8')
    expect(world.kclManager.code).toBe(source)
  })

  it('does not use original circle coordinates after mirroring', async () => {
    const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  circle1 = circle(center = [10mm, 0mm], start = [12mm, 0mm])
}
mirrored = mirror2d(base, axis = Y)
profile = region(point = [-10mm, 0mm], sketch = mirrored)
@(feature_tree = true)
fn post(height) { return extrude(profile, length = height) }
answer = post(height = 10mm)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const height = await getKclCommandValue(
      '20mm',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: height },
      })
    ).toMatchObject({
      message: expect.stringContaining('geometry measurements are estimated'),
    })
    expect(world.kclManager.code).toBe(source)
  })

  it('does not trust mirrored profile coordinates when revolving', async () => {
    const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  bottom = line(start = [10mm, 0mm], end = [20mm, 0mm])
  right = line(start = [20mm, 0mm], end = [20mm, 10mm])
  top = line(start = [20mm, 10mm], end = [10mm, 10mm])
  left = line(start = [10mm, 10mm], end = [10mm, 0mm])
}
profile = region(point = [15mm, 5mm], sketch = base)
@(feature_tree = true)
fn makeBody(flip) {
  moved = if flip { mirror2d(profile, axis = Y) } else { profile }
  body = revolve(moved, axis = { direction = [0, 1], origin = [-20mm, 0mm] }, angle = 90deg)
  return fillet(body, tags = [body.sketch.tags.right], radius = 0.2mm)
}
result = makeBody(flip = false)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const flip = await getKclCommandValue(
      'true',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: flip },
      })
    ).toMatchObject({
      message: expect.stringContaining('geometry measurements are estimated'),
    })
    expect(world.kclManager.code).toBe(source)
  })

  it('does not trust mirrored sketch closure when extruding', async () => {
    const source = `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn makeBody(offset) {
  path = sketch(on = XZ) {
    first = line(start = [0mm, 8.5mm], end = [20mm, 0mm])
    second = line(start = [20mm, 0mm], end = [offset, -8.5mm])
  }
  mirrored = mirror2d(path, axis = Y)
  return extrude(mirrored, length = 10mm)
}
result = makeBody(offset = 0mm)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const offset = await getKclCommandValue(
      '5mm',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: offset },
      })
    ).toMatchObject({
      message: expect.stringContaining('geometry measurements are estimated'),
    })
    expect(world.kclManager.code).toBe(source)
  })

  it.each([
    {
      operation: 'sweeping',
      setup: `rail = sketch(on = XY) {
    line(start = [0mm, 0mm], end = [0mm, 10mm])
  }`,
      result: 'sweep(mirrored, path = rail)',
    },
    {
      operation: 'lofting',
      setup: 'other = translate(clone(mirrored), z = 10mm)',
      result: 'loft([mirrored, other])',
    },
  ])(
    'does not trust mirrored sketch closure when $operation',
    async ({ setup, result }) => {
      const source = `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn makeBody(offset) {
  path = sketch(on = XZ) {
    first = line(start = [0mm, 8.5mm], end = [20mm, 0mm])
    second = line(start = [20mm, 0mm], end = [offset, -8.5mm])
  }
  mirrored = mirror2d(path, axis = Y)
  ${setup}
  return ${result}
}
result = makeBody(offset = 0mm)`
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const offset = await getKclCommandValue(
        '5mm',
        world.instance,
        world.rustContext
      )
      expect(
        await edit.command.reviewValidation?.({
          ...world.commandBarActor.getSnapshot().context,
          argumentsToSubmit: { argument0: offset },
        })
      ).toMatchObject({
        message: expect.stringContaining('geometry measurements are estimated'),
      })
      expect(world.kclManager.code).toBe(source)
    }
  )

  it.each([
    'faces = [faceId(body, index = faceIndex)]',
    'faceIndices = [faceIndex]',
  ])(
    'rejects a face index that only the engine can verify via %s',
    async (faces) => {
      const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  circle1 = circle(center = [0mm, 0mm], start = [5mm, 0mm])
}
profile = region(segments = [base.circle1])
body = extrude(profile, length = 10mm)
@(feature_tree = true)
fn cut(faceIndex) {
  return deleteFace(body, ${faces})
}
answer = cut(faceIndex = 2)`
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const invalidIndex = await getKclCommandValue(
        '999',
        world.instance,
        world.rustContext
      )
      expect(
        await edit.command.reviewValidation?.({
          ...world.commandBarActor.getSnapshot().context,
          argumentsToSubmit: { argument0: invalidIndex },
        })
      ).toMatchObject({
        message: expect.stringContaining('geometry measurements are estimated'),
      })
      expect(world.kclManager.code).toBe(source)
    }
  )

  it('rejects an unavailable joined-surface cap edit', async () => {
    const source = `@settings(kclVersion = 3.0)
profiles = sketch(on = XY) {
  circleA = circle(center = [0mm, 0mm], start = [2mm, 0mm])
  circleB = circle(center = [8mm, 0mm], start = [10mm, 0mm])
}
sectionA = region(segments = [profiles.circleA])
sectionB = region(segments = [profiles.circleB])
surfaceA = extrude(sectionA, length = 3mm, bodyType = SURFACE)
surfaceB = extrude(sectionB, length = 3mm, bodyType = SURFACE)
joined = joinSurfaces([surfaceA, surfaceB])
@(feature_tree = true)
fn makeElbow(removeCap) {
  return if removeCap { deleteFace(joined, faces = [END]) } else { joined }
}
elbow = makeElbow(removeCap = false)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const removeCap = await getKclCommandValue(
      'true',
      world.instance,
      world.rustContext
    )
    const values = { argument0: removeCap }
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: values,
      })
    ).toMatchObject({
      message: expect.stringContaining('Expected an end face'),
    })
  })

  it.each([
    'deleteFace(opened, faces = [END])',
    'deleteFace(body, faces = [END])',
    'sketch(on = faceOf(opened, face = END)) { circle1 = circle(center = [0mm, 0mm], start = [1mm, 0mm]) }',
  ])('rejects use of a cap removed by shell through %s', async (action) => {
    const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  circle1 = circle(center = [0mm, 0mm], start = [5mm, 0mm])
}
profile = region(segments = [base.circle1])
body = extrude(profile, length = 10mm)
opened = shell(body, faces = [END], thickness = 1mm)
@(feature_tree = true)
fn useCap(useAgain) {
  child = if useAgain { ${action} } else { 0 }
  return opened
}
result = useCap(useAgain = false)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const useAgain = await getKclCommandValue(
      'true',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: useAgain },
      })
    ).toMatchObject({
      message: expect.stringContaining('Expected an end face'),
    })
  })

  it.each(['START', 'END'])(
    'rejects a synthetic %s cap on a surface extrusion',
    async (cap) => {
      const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  circle1 = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
profile = region(segments = [base.circle1])
sheet = extrude(profile, length = 3mm, bodyType = SURFACE)
@(feature_tree = true)
fn makeSheet(removeCap) {
  return if removeCap { deleteFace(sheet, faces = [${cap}]) } else { sheet }
}
result = makeSheet(removeCap = false)`
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const removeCap = await getKclCommandValue(
        'true',
        world.instance,
        world.rustContext
      )
      const values = { argument0: removeCap }
      expect(
        await edit.command.reviewValidation?.({
          ...world.commandBarActor.getSnapshot().context,
          argumentsToSubmit: values,
        })
      ).toMatchObject({
        message: expect.stringContaining(
          cap === 'START' ? 'Expected a start face' : 'Expected an end face'
        ),
      })
    }
  )

  it.each(['START', 'END'])(
    'rejects a synthetic %s cap on a full revolve',
    async (cap) => {
      const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  circle1 = circle(center = [15mm, 0mm], start = [20mm, 0mm])
}
profile = region(segments = [base.circle1])
body = revolve(profile, axis = Y)
@(feature_tree = true)
fn makeRing(removeCap) {
  return if removeCap { deleteFace(body, faces = [${cap}]) } else { body }
}
result = makeRing(removeCap = false)`
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const removeCap = await getKclCommandValue(
        'true',
        world.instance,
        world.rustContext
      )
      const values = { argument0: removeCap }
      expect(
        await edit.command.reviewValidation?.({
          ...world.commandBarActor.getSnapshot().context,
          argumentsToSubmit: values,
        })
      ).toMatchObject({
        message: expect.stringContaining(
          cap === 'START' ? 'Expected a start face' : 'Expected an end face'
        ),
      })
    }
  )

  const revolveAxisSource = (
    axis: string,
    action: string,
    fallback = '0',
    guide = ''
  ) => `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  bottom = line(start = [0mm, 0mm], end = [10mm, 0mm])
  right = line(start = [10mm, 0mm], end = [10mm, 10mm])
  top = line(start = [10mm, 10mm], end = [0mm, 10mm])
  left = line(start = [0mm, 10mm], end = [0mm, 0mm])
}
${guide}
profile = region(point = [5mm, 5mm], sketch = base)
@(feature_tree = true)
fn makeBody(useWall) {
  body = revolve(profile, axis = ${axis})
  child = if useWall { ${action} } else { ${fallback} }
  return body
}
result = makeBody(useWall = false)`

  it.each(['Y', 'base.left'] as const)(
    'rejects a face from an edge on the revolve axis %s',
    async (axis) => {
      const source = revolveAxisSource(
        axis,
        'faceOf(body, face = body.sketch.tags.left)'
      )
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const useWall = await getKclCommandValue(
        'true',
        world.instance,
        world.rustContext
      )
      const values = { argument0: useWall }
      expect(
        await edit.command.reviewValidation?.({
          ...world.commandBarActor.getSnapshot().context,
          argumentsToSubmit: values,
        })
      ).toMatchObject({
        message: expect.stringContaining('requires a face tag'),
      })
    }
  )

  it.each([
    { leftX: '-1mm', crosses: true },
    { leftX: '0mm', crosses: false },
  ])('handles a revolve profile at x = $leftX', async ({ leftX, crosses }) => {
    const source = `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn makeBody(leftX) {
  base = sketch(on = XY) {
    bottom = line(start = [leftX, 0mm], end = [20mm, 0mm])
    right = line(start = [20mm, 0mm], end = [20mm, 10mm])
    top = line(start = [20mm, 10mm], end = [leftX, 10mm])
    left = line(start = [leftX, 10mm], end = [leftX, 0mm])
  }
  profile = region(point = [15mm, 5mm], sketch = base)
  return revolve(profile, axis = Y, angle = 180deg)
}
result = makeBody(leftX = 10mm)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const left = await getKclCommandValue(
      leftX,
      world.instance,
      world.rustContext
    )
    const validation = await edit.command.reviewValidation?.({
      ...world.commandBarActor.getSnapshot().context,
      argumentsToSubmit: { argument0: left },
    })
    if (crosses) {
      expect(validation).toMatchObject({
        message: expect.stringContaining('Revolve profile crosses the axis'),
      })
    } else {
      expect(validation).toBeUndefined()
    }
    expect(world.kclManager.code).toBe(source)
  })

  it('does not validate a negative revolve tolerance', async () => {
    const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  c = circle(center = [15mm, 0mm], start = [20mm, 0mm])
}
profile = region(segments = [base.c])
@(feature_tree = true)
fn makeBody(tol) {
  return revolve(profile, axis = Y, angle = 90deg, tolerance = tol)
}
result = makeBody(tol = 0.01mm)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const review = async (value: string) =>
      edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: {
          argument0: await getKclCommandValue(
            value,
            world.instance,
            world.rustContext
          ),
        },
      })
    expect(await review('-0.01mm')).toMatchObject({
      message: expect.stringContaining('Revolve tolerance must be nonnegative'),
    })
    expect(await review('0.02mm')).toBeUndefined()
    expect(world.kclManager.code).toBe(source)
  })

  it.each([
    { extra: '', radius: '12mm', crosses: true },
    {
      extra: 'other = circle(center = [-20mm, 0mm], start = [-22mm, 0mm])',
      radius: '4mm',
      crosses: false,
    },
  ])(
    'checks only the selected circle at radius $radius',
    async ({ extra, radius, crosses }) => {
      const source = `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn makeRing(r) {
  base = sketch(on = XY) {
    c = circle(center = [10mm, 0mm], start = [10mm + r, 0mm])
    ${extra}
  }
  profile = region(segments = [base.c])
  return revolve(profile, axis = Y, angle = 180deg)
}
result = makeRing(r = 2mm)`
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const value = await getKclCommandValue(
        radius,
        world.instance,
        world.rustContext
      )
      const validation = await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: value },
      })
      if (crosses) {
        expect(validation).toMatchObject({
          message: expect.stringContaining('Revolve profile crosses the axis'),
        })
      } else {
        expect(validation).toBeUndefined()
      }
      expect(world.kclManager.code).toBe(source)
    }
  )

  it('does not validate a surface revolve with no remaining face', async () => {
    const source = `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn makeWall(x) {
  rail = sketch(on = XY) {
    edge = line(start = [x, 0mm], end = [x, 10mm])
  }
  return revolve(rail.edge, axis = Y, angle = 180deg, bodyType = SURFACE)
}
result = makeWall(x = 10mm)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const review = async (value: string) =>
      edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: {
          argument0: await getKclCommandValue(
            value,
            world.instance,
            world.rustContext
          ),
        },
      })
    expect(await review('0mm')).toMatchObject({
      message: expect.stringContaining(
        'Revolve profile has no face away from the axis'
      ),
    })
    expect(await review('20mm')).toBeUndefined()
    expect(world.kclManager.code).toBe(source)
  })

  it('does not validate a solid revolve with an open profile', async () => {
    const source = `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn makeBody(gap) {
  base = sketch(on = XY) {
    bottom = line(start = [10mm, 0mm], end = [15mm, 0mm])
    right = line(start = [15mm, 0mm], end = [15mm, 5mm])
    top = line(start = [15mm, 5mm], end = [10mm, 5mm])
    left = line(start = [10mm, 5mm], end = [10mm, gap])
  }
  return revolve(base, axis = Y, angle = 90deg)
}
result = makeBody(gap = 0mm)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const review = async (value: string) =>
      edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: {
          argument0: await getKclCommandValue(
            value,
            world.instance,
            world.rustContext
          ),
        },
      })
    expect(await review('3mm')).toMatchObject({
      message: expect.stringContaining('solid revolve an open profile'),
    })
    expect(await review('0mm')).toBeUndefined()
    expect(world.kclManager.code).toBe(source)
  })

  it('does not validate a revolve around a collapsed guide', async () => {
    const source = `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn makeBody(height) {
  base = sketch(on = XY) {
    c = circle(center = [20mm, 0mm], start = [25mm, 0mm])
    guide = line(start = [0mm, 0mm], end = [0mm, height])
  }
  profile = region(segments = [base.c])
  return revolve(profile, axis = base.guide, angle = 90deg)
}
result = makeBody(height = 10mm)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const height = await getKclCommandValue(
      '0mm',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: height },
      })
    ).toMatchObject({
      message: expect.stringContaining('collapsed revolve axis'),
    })
    expect(world.kclManager.code).toBe(source)
  })

  it('does not guess a revolve axis from another sketch plane', async () => {
    const source = revolveAxisSource(
      'guide.axisLine',
      'faceOf(body, face = body.sketch.tags.left)',
      'body',
      `guide = sketch(on = YZ) {
  axisLine = line(start = [0mm, 0mm], end = [10mm, 0mm])
}`
    )
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const useWall = await getKclCommandValue(
      'true',
      world.instance,
      world.rustContext
    )
    const values = { argument0: useWall }
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: values,
      })
    ).toMatchObject({
      message: expect.stringContaining('geometry measurements are estimated'),
    })
  })

  it('rejects a construction line as a revolve axis', async () => {
    const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  bottom = line(start = [0mm, 0mm], end = [10mm, 0mm])
  right = line(start = [10mm, 0mm], end = [10mm, 10mm])
  top = line(start = [10mm, 10mm], end = [0mm, 10mm])
  left = line(start = [0mm, 10mm], end = [0mm, 0mm])
  guide = line(start = [-1mm, 0mm], end = [-1mm, 10mm], construction = true)
}
profile = region(point = [5mm, 5mm], sketch = base)
@(feature_tree = true)
fn makeBody(useGuide) {
  axis = if useGuide { base.guide } else { base.left }
  return revolve(profile, axis = axis)
}
result = makeBody(useGuide = false)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const useGuide = await getKclCommandValue(
      'true',
      world.instance,
      world.rustContext
    )
    const values = { argument0: useGuide }
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: values,
      })
    ).toMatchObject({
      message: expect.stringContaining(
        'construction segment as a revolve axis'
      ),
    })
  })

  it.each([
    {
      name: 'helix axis',
      useAs: 'helix axis',
      action:
        'helix(axis = axis, radius = 2mm, revolutions = 3, angleStart = 0deg, length = 10mm)',
    },
    {
      name: '3D mirror axis',
      useAs: 'mirror axis',
      action: 'mirror3d(extrude(profile, length = 5mm), across = axis)',
    },
    {
      name: '2D mirror axis',
      useAs: 'mirror axis',
      action: 'mirror2d(base, axis = axis)',
    },
    {
      name: 'extrusion direction',
      useAs: 'extrusion direction',
      action: 'extrude(profile, length = 5mm, direction = axis)',
    },
  ])('rejects a construction line as a $name', async ({ action, useAs }) => {
    const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  bottom = line(start = [0mm, 0mm], end = [10mm, 0mm])
  right = line(start = [10mm, 0mm], end = [10mm, 10mm])
  top = line(start = [10mm, 10mm], end = [0mm, 10mm])
  left = line(start = [0mm, 10mm], end = [0mm, 0mm])
  guide = line(start = [-1mm, 0mm], end = [-1mm, 10mm], construction = true)
}
profile = region(point = [5mm, 5mm], sketch = base)
@(feature_tree = true)
fn makeBody(useGuide) {
  axis = if useGuide { base.guide } else { base.left }
  return ${action}
}
result = makeBody(useGuide = false)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const useGuide = await getKclCommandValue(
      'true',
      world.instance,
      world.rustContext
    )
    const values = { argument0: useGuide }
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: values,
      })
    ).toMatchObject({
      message: expect.stringContaining(`construction segment as a ${useAs}`),
    })
  })

  it.each([
    {
      name: 'helix axis',
      useAs: 'helix axis',
      action:
        'helix(axis = rail.a, radius = 2mm, revolutions = 3, angleStart = 0deg, length = 10mm)',
    },
    {
      name: '3D mirror axis',
      useAs: 'mirror axis',
      action: 'mirror3d(extrude(profile, length = 5mm), across = rail.a)',
    },
    {
      name: '2D mirror axis',
      useAs: 'mirror axis',
      action: 'mirror2d(base, axis = rail.a)',
    },
    {
      name: 'extrusion direction',
      useAs: 'extrusion direction',
      action: 'extrude(profile, length = 5mm, direction = rail.a)',
    },
    {
      name: 'tagged helix axis',
      useAs: 'helix axis',
      action:
        'helix(axis = rail.meta.sketch.tags.a, radius = 2mm, revolutions = 3, angleStart = 0deg, length = 10mm)',
    },
    {
      name: 'tagged 3D mirror axis',
      useAs: 'mirror axis',
      action:
        'mirror3d(extrude(profile, length = 5mm), across = rail.meta.sketch.tags.a)',
    },
    {
      name: 'tagged 2D mirror axis',
      useAs: 'mirror axis',
      action: 'mirror2d(base, axis = rail.meta.sketch.tags.a)',
    },
    {
      name: 'tagged extrusion direction',
      useAs: 'extrusion direction',
      action:
        'extrude(profile, length = 5mm, direction = rail.meta.sketch.tags.a)',
    },
  ])('does not validate a collapsed $name', async ({ action, useAs }) => {
    const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  bottom = line(start = [0mm, 0mm], end = [10mm, 0mm])
  right = line(start = [10mm, 0mm], end = [10mm, 10mm])
  top = line(start = [10mm, 10mm], end = [0mm, 10mm])
  left = line(start = [0mm, 10mm], end = [0mm, 0mm])
}
profile = region(point = [5mm, 5mm], sketch = base)
@(feature_tree = true)
fn makeBody(run) {
  rail = sketch(on = XY) {
    a = line(start = [-1mm, 0mm], end = [-1mm, run])
  }
  return ${action}
}
result = makeBody(run = 10mm)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const run = await getKclCommandValue(
      '0mm',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: run },
      })
    ).toMatchObject({
      message: expect.stringContaining(`collapsed ${useAs}`),
    })
    expect(world.kclManager.code).toBe(source)
  })

  it('does not validate a zero direction vector for a helix', async () => {
    const source = `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn makeHelix(run) {
  return helix(
    axis = { direction = [0mm, 0mm, run], origin = [0mm, 0mm, 0mm] },
    radius = 2mm,
    revolutions = 3,
    angleStart = 0deg,
    length = 10mm,
  )
}
result = makeHelix(run = 1mm)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const run = await getKclCommandValue(
      '0mm',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: run },
      })
    ).toMatchObject({
      message: expect.stringContaining('collapsed helix axis'),
    })
    expect(world.kclManager.code).toBe(source)
  })

  it('does not validate a zero extrusion direction vector', async () => {
    const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  c = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
profile = region(segments = [base.c])
@(feature_tree = true)
fn makeBody(run) {
  return extrude(profile, length = 5mm, direction = [0mm, 0mm, run])
}
result = makeBody(run = 1mm)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const run = await getKclCommandValue(
      '0mm',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: run },
      })
    ).toMatchObject({
      message: expect.stringContaining('collapsed extrusion direction'),
    })
    expect(world.kclManager.code).toBe(source)
  })

  it('does not validate a curved tagged helix axis', async () => {
    const source = `@settings(kclVersion = 3.0)
rail = sketch(on = XY) {
  c = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
@(feature_tree = true)
fn makeHelix(curved) {
  axis = if curved { rail.meta.sketch.tags.c } else { Z }
  return helix(axis = axis, radius = 2mm, revolutions = 3, angleStart = 0deg, length = 10mm)
}
result = makeHelix(curved = false)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const curved = await getKclCommandValue(
      'true',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: curved },
      })
    ).toMatchObject({
      message: expect.stringContaining('curved helix axis'),
    })
    expect(world.kclManager.code).toBe(source)
  })

  it.each([
    { name: 'radius', value: '2mm', changed: '0mm' },
    { name: 'length', value: '10mm', changed: '0mm' },
    { name: 'revolutions', value: '3', changed: '0' },
  ])('does not validate zero helix $name', async ({ name, value, changed }) => {
    const source = `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn makeHelix(value) {
  return helix(
    axis = Z,
    radius = ${name === 'radius' ? 'value' : '2mm'},
    revolutions = ${name === 'revolutions' ? 'value' : '3'},
    angleStart = 0deg,
    length = ${name === 'length' ? 'value' : '10mm'},
  )
}
result = makeHelix(value = ${value})`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const zero = await getKclCommandValue(
      changed,
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: zero },
      })
    ).toMatchObject({
      message: expect.stringContaining(
        'Helix radius and explicit-axis length must be nonzero'
      ),
    })
    expect(world.kclManager.code).toBe(source)
  })

  it.each([
    {
      name: 'zero cylinder turns',
      setup: `base = sketch(on = XY) {
  c = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
profile = region(segments = [base.c])
body = extrude(profile, length = 10mm)`,
      call: 'cylinder = body, revolutions = val, angleStart = 0deg',
      changed: '0',
      rejects: true,
    },
    {
      name: 'too many explicit-axis turns',
      setup: '',
      call: 'axis = Z, radius = 2mm, length = 10mm, revolutions = val, angleStart = 0deg',
      changed: '12001',
      rejects: true,
    },
    {
      name: 'edge-derived length',
      setup: `rail = sketch(on = XY) {
  a = line(start = [0mm, 0mm], end = [0mm, 10mm])
}`,
      call: 'axis = rail.a, radius = 2mm, length = 0mm, revolutions = val, angleStart = 0deg',
      changed: '4',
      rejects: false,
    },
  ])('handles helix $name', async ({ setup, call, changed, rejects }) => {
    const source = `@settings(kclVersion = 3.0)
${setup}
@(feature_tree = true)
fn makeHelix(val) {
  return helix(${call})
}
result = makeHelix(val = 3)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const val = await getKclCommandValue(
      changed,
      world.instance,
      world.rustContext
    )
    const validation = await edit.command.reviewValidation?.({
      ...world.commandBarActor.getSnapshot().context,
      argumentsToSubmit: { argument0: val },
    })
    if (rejects) {
      expect(validation).toMatchObject({
        message: expect.stringContaining(
          'revolutions must be nonzero and at most 12000'
        ),
      })
    } else {
      expect(validation).toBeUndefined()
    }
    expect(world.kclManager.code).toBe(source)
  })

  it.each([
    {
      name: 'box',
      setup: `boxSketch = sketch(on = XY) {
  bottom = line(start = [10mm, 0mm], end = [20mm, 0mm])
  right = line(start = [20mm, 0mm], end = [20mm, 10mm])
  top = line(start = [20mm, 10mm], end = [10mm, 10mm])
  left = line(start = [10mm, 10mm], end = [10mm, 0mm])
}
otherBody = extrude(region(point = [15mm, 5mm], sketch = boxSketch), length = 10mm)`,
    },
    {
      name: 'revolved ring',
      setup: `ringSketch = sketch(on = XY) {
  c = circle(center = [10mm, 0mm], start = [12mm, 0mm])
}
otherBody = revolve(region(segments = [ringSketch.c]), axis = Y)`,
    },
  ])('does not validate a $name as a helix cylinder', async ({ setup }) => {
    const source = `@settings(kclVersion = 3.0)
roundSketch = sketch(on = XY) {
  c = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
roundBody = extrude(region(segments = [roundSketch.c]), length = 10mm)
${setup}
@(feature_tree = true)
fn makeHelix(useOther, turns) {
  body = if useOther { otherBody } else { roundBody }
  return helix(cylinder = body, revolutions = turns, angleStart = 0deg)
}
result = makeHelix(useOther = false, turns = 3)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const useOther = await getKclCommandValue(
      'false',
      world.instance,
      world.rustContext
    )
    const turns = await getKclCommandValue(
      '3',
      world.instance,
      world.rustContext
    )
    const review = (argument0: typeof useOther, argument1: typeof turns) =>
      edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0, argument1 },
      })
    expect(
      await review(
        useOther,
        await getKclCommandValue('4', world.instance, world.rustContext)
      )
    ).toBeUndefined()
    expect(
      await review(
        await getKclCommandValue('true', world.instance, world.rustContext),
        turns
      )
    ).toMatchObject({
      message: expect.stringContaining('geometry measurements are estimated'),
    })
    expect(world.kclManager.code).toBe(source)
  })

  it.each([
    {
      name: 'scaled body',
      body: `body = extrude(profile, length = 10mm)
  cylinder = scale(body, x = stretch)`,
    },
    {
      name: 'scaled profile',
      body: `scaled = scale(profile, x = stretch)
  cylinder = extrude(scaled, length = 10mm)`,
    },
  ])('does not validate a helix on a $name', async ({ body }) => {
    const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  c = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
profile = region(segments = [base.c])
@(feature_tree = true)
fn makeHelix(stretch, turns) {
  ${body}
  return helix(cylinder = cylinder, revolutions = turns, angleStart = 0deg)
}
result = makeHelix(stretch = 1, turns = 3)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const review = async (stretch: string, turns: string) =>
      edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: {
          argument0: await getKclCommandValue(
            stretch,
            world.instance,
            world.rustContext
          ),
          argument1: await getKclCommandValue(
            turns,
            world.instance,
            world.rustContext
          ),
        },
      })
    expect(await review('1', '4')).toBeUndefined()
    expect(await review('2', '3')).toMatchObject({
      message: expect.stringContaining('geometry measurements are estimated'),
    })
    expect(world.kclManager.code).toBe(source)
  })

  it.each([
    {
      name: 'mirror axis',
      action:
        'mirror3d(body, across = { sideFaces = [body.sketch.tags.left, body.sketch.tags.bottom] })',
    },
    {
      name: 'helix axis',
      action:
        'helix(axis = { sideFaces = [body.sketch.tags.left, body.sketch.tags.bottom] }, radius = 2mm, revolutions = 3, angleStart = 0deg, length = 10mm)',
    },
  ])('does not use a missing revolve face for a $name', async ({ action }) => {
    const source = revolveAxisSource('Y', action, 'body')
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const useWall = await getKclCommandValue(
      'true',
      world.instance,
      world.rustContext
    )
    const values = { argument0: useWall }
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: values,
      })
    ).toMatchObject({
      message: expect.stringContaining('missing revolve face'),
    })
  })

  it.each([
    {
      name: 'helix axis',
      action:
        'helix(axis = body.sketch.tags.left, radius = 2mm, revolutions = 3, angleStart = 0deg, length = 10mm)',
    },
    {
      name: 'mirror axis',
      action: 'mirror3d(body, across = body.sketch.tags.left)',
    },
  ])('does not use a missing revolve edge as a $name', async ({ action }) => {
    const source = revolveAxisSource('Y', action, 'body')
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const useWall = await getKclCommandValue(
      'true',
      world.instance,
      world.rustContext
    )
    const values = { argument0: useWall }
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: values,
      })
    ).toMatchObject({
      message: expect.stringContaining(
        'edge that still exists after the revolve'
      ),
    })
  })

  it.each([
    { name: 'clone', copy: 'clone(body)' },
    { name: 'mirror', copy: 'mirror3d(body, across = YZ)[0]' },
    {
      name: 'linear pattern',
      copy: 'patternLinear3d(body, instances = 2, distance = 20mm, axis = [1, 0, 0])[1]',
    },
    {
      name: 'circular pattern',
      copy: 'patternCircular3d(body, instances = 2, axis = Z)[1]',
    },
  ])('does not restore a missing revolve edge on a $name', async ({ copy }) => {
    const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  bottom = line(start = [0mm, 0mm], end = [10mm, 0mm])
  right = line(start = [10mm, 0mm], end = [10mm, 10mm])
  top = line(start = [10mm, 10mm], end = [0mm, 10mm])
  left = line(start = [0mm, 10mm], end = [0mm, 0mm])
}
profile = region(point = [5mm, 5mm], sketch = base)
@(feature_tree = true)
fn makeBody(useWall) {
  body = revolve(profile, axis = Y, angle = 90deg)
  copy = ${copy}
  child = if useWall {
    helix(axis = copy.sketch.tags.left, radius = 2mm, revolutions = 3, angleStart = 0deg, length = 10mm)
  } else { body }
  return body
}
result = makeBody(useWall = false)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const useWall = await getKclCommandValue(
      'true',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: useWall },
      })
    ).toMatchObject({
      message: expect.stringContaining(
        'edge that still exists after the revolve'
      ),
    })
    expect(world.kclManager.code).toBe(source)
  })

  it('keeps the original sketch edge available after revolve', async () => {
    const source = revolveAxisSource(
      'Y',
      'helix(axis = base.left, radius = 2mm, revolutions = 3, angleStart = 0deg, length = 10mm)',
      'body'
    )
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const useWall = await getKclCommandValue(
      'true',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: useWall },
      })
    ).toBeUndefined()
  })

  it('keeps an independent sketch copy edge available after revolving the original', async () => {
    const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  bottom = line(start = [0mm, 0mm], end = [10mm, 0mm])
  right = line(start = [10mm, 0mm], end = [10mm, 10mm])
  top = line(start = [10mm, 10mm], end = [0mm, 10mm])
  left = line(start = [0mm, 10mm], end = [0mm, 0mm])
}
profile = region(point = [5mm, 5mm], sketch = base)
duplicate = clone(profile)
body = revolve(profile, axis = Y, angle = 90deg)
duplicateBody = extrude(duplicate, length = 10mm)
@(feature_tree = true)
fn finish(radius) {
  return fillet(duplicateBody, tags = [duplicateBody.sketch.tags.left], radius = radius)
}
result = finish(radius = 0.5mm)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const radius = await getKclCommandValue(
      '1mm',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: radius },
      })
    ).toBeUndefined()
  })

  it.each(['fillet', 'chamfer'] as const)(
    'rejects a missing edge from another body in %s',
    async (cut) => {
      const action =
        cut === 'fillet'
          ? 'fillet(duplicateBody, tags = [edge], radius = 0.5mm)'
          : 'chamfer(duplicateBody, tags = [edge], length = 0.5mm)'
      const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  bottom = line(start = [0mm, 0mm], end = [10mm, 0mm])
  right = line(start = [10mm, 0mm], end = [10mm, 10mm])
  top = line(start = [10mm, 10mm], end = [0mm, 10mm])
  left = line(start = [0mm, 10mm], end = [0mm, 0mm])
}
profile = region(point = [5mm, 5mm], sketch = base)
duplicate = clone(profile)
body = revolve(profile, axis = Y, angle = 90deg)
duplicateBody = extrude(duplicate, length = 10mm)
@(feature_tree = true)
fn finish(useMissing) {
  edge = if useMissing { body.sketch.tags.left } else { duplicateBody.sketch.tags.left }
  return ${action}
}
result = finish(useMissing = false)`
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const useMissing = await getKclCommandValue(
        'true',
        world.instance,
        world.rustContext
      )
      expect(
        await edit.command.reviewValidation?.({
          ...world.commandBarActor.getSnapshot().context,
          argumentsToSubmit: { argument0: useMissing },
        })
      ).toMatchObject({
        message: expect.stringContaining(
          'edge that still exists after the revolve'
        ),
      })
    }
  )

  it.each(['fillet', 'chamfer'] as const)(
    'rejects a missing edge from another body in %s edges',
    async (cut) => {
      const parameter = cut === 'fillet' ? 'radius' : 'length'
      const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  bottom = line(start = [0mm, 0mm], end = [10mm, 0mm])
  right = line(start = [10mm, 0mm], end = [10mm, 10mm])
  top = line(start = [10mm, 10mm], end = [0mm, 10mm])
  left = line(start = [0mm, 10mm], end = [0mm, 0mm])
}
profile = region(point = [5mm, 5mm], sketch = base)
duplicate = clone(profile)
body = revolve(profile, axis = Y, angle = 90deg)
duplicateBody = extrude(duplicate, length = 10mm, tagEnd = $lid)
@(feature_tree = true)
fn finish(useMissing) {
  edge = if useMissing { body.sketch.tags.left } else { duplicateBody.sketch.tags.left }
  return ${cut}(duplicateBody, edges = [{ sideFaces = [edge, duplicateBody.faces.lid] }], ${parameter} = 0.5mm)
}
result = finish(useMissing = false)`
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const useMissing = await getKclCommandValue(
        'true',
        world.instance,
        world.rustContext
      )
      expect(
        await edit.command.reviewValidation?.({
          ...world.commandBarActor.getSnapshot().context,
          argumentsToSubmit: { argument0: useMissing },
        })
      ).toMatchObject({
        message: expect.stringContaining('missing revolve face'),
      })
    }
  )

  it.each([
    { name: 'opposite side faces', argument: 'argument0', next: 'true' },
    { name: 'out-of-range edge index', argument: 'argument1', next: '99' },
  ])(
    'does not trust $name in a draft edge specifier',
    async ({ argument, next }) => {
      const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  bottom = line(start = [0mm, 0mm], end = [10mm, 0mm])
  right = line(start = [10mm, 0mm], end = [10mm, 10mm])
  top = line(start = [10mm, 10mm], end = [0mm, 10mm])
  left = line(start = [0mm, 10mm], end = [0mm, 0mm])
}
profile = region(point = [5mm, 5mm], sketch = base)
@(feature_tree = true)
fn finish(useOpposite, edgeIndex) {
  body = extrude(profile, length = 10mm)
  side = if useOpposite { body.sketch.tags.top } else { body.sketch.tags.right }
  return fillet(body, edges = [{ sideFaces = [body.sketch.tags.bottom, side], index = edgeIndex }], radius = 0.5mm)
}
result = finish(useOpposite = false, edgeIndex = 0)`
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const useOpposite = await getKclCommandValue(
        argument === 'argument0' ? next : 'false',
        world.instance,
        world.rustContext
      )
      const edgeIndex = await getKclCommandValue(
        argument === 'argument1' ? next : '0',
        world.instance,
        world.rustContext
      )
      expect(
        await edit.command.reviewValidation?.({
          ...world.commandBarActor.getSnapshot().context,
          argumentsToSubmit: { argument0: useOpposite, argument1: edgeIndex },
        })
      ).toMatchObject({
        message: expect.stringContaining('geometry measurements are estimated'),
      })
    }
  )

  it.each([
    {
      name: 'mirror axis',
      action: 'mirror3d(body, across = edge)',
    },
    {
      name: 'helix axis',
      action:
        'helix(axis = edge, radius = 2mm, revolutions = 3, angleStart = 0deg, length = 10mm)',
    },
    {
      name: 'extrusion direction',
      action: 'extrude(secondProfile, length = 5mm, direction = edge)',
    },
  ])('does not trust an out-of-range $name edge index', async ({ action }) => {
    const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  bottom = line(start = [0mm, 0mm], end = [10mm, 0mm])
  right = line(start = [10mm, 0mm], end = [10mm, 10mm])
  top = line(start = [10mm, 10mm], end = [0mm, 10mm])
  left = line(start = [0mm, 10mm], end = [0mm, 0mm])
}
profile = region(point = [5mm, 5mm], sketch = base)
body = extrude(profile, length = 10mm)
secondProfile = region(point = [5mm, 5mm], sketch = base)
@(feature_tree = true)
fn makeBody(edgeIndex) {
  edge = { sideFaces = [body.sketch.tags.bottom, body.sketch.tags.right], index = edgeIndex }
  return ${action}
}
result = makeBody(edgeIndex = 0)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const edgeIndex = await getKclCommandValue(
      '99',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: edgeIndex },
      })
    ).toMatchObject({
      message: expect.stringContaining('geometry measurements are estimated'),
    })
    expect(world.kclManager.code).toBe(source)
  })

  it.each([
    {
      name: 'fillet',
      work: 'fillet(body, tags = [edge], radius = 0.5mm)',
      result: 'child',
    },
    {
      name: 'chamfer',
      work: 'chamfer(body, tags = [edge], length = 0.5mm)',
      result: 'child',
    },
    {
      name: 'bounded edge',
      work: 'getBoundedEdge(body, edge = edge)',
      result: 'body',
    },
  ])(
    'does not use a face tag as a direct edge in $name',
    async ({ work, result }) => {
      const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  bottom = line(start = [0mm, 0mm], end = [10mm, 0mm])
  right = line(start = [10mm, 0mm], end = [10mm, 10mm])
  top = line(start = [10mm, 10mm], end = [0mm, 10mm])
  left = line(start = [0mm, 10mm], end = [0mm, 0mm])
}
profile = region(point = [5mm, 5mm], sketch = base)
body = extrude(profile, length = 10mm, tagEnd = $lid)
@(feature_tree = true)
fn finish(useFace) {
  edge = if useFace { body.faces.lid } else { body.sketch.tags.bottom }
  child = ${work}
  return ${result}
}
result = finish(useFace = false)`
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const useFace = await getKclCommandValue(
        'true',
        world.instance,
        world.rustContext
      )
      expect(
        await edit.command.reviewValidation?.({
          ...world.commandBarActor.getSnapshot().context,
          argumentsToSubmit: { argument0: useFace },
        })
      ).toMatchObject({
        message: expect.stringContaining('geometry measurements are estimated'),
      })
      expect(world.kclManager.code).toBe(source)
    }
  )

  it.each([
    {
      name: 'shell face',
      action:
        'shell(body, faces = [if useOther { otherBody.faces.otherCap } else { body.faces.lid }], thickness = 1mm)',
    },
    {
      name: 'fillet edge',
      action:
        'fillet(body, tags = [if useOther { otherBody.sketch.tags.bottom } else { body.sketch.tags.bottom }], radius = 0.5mm)',
    },
  ])("does not trust another solid's $name", async ({ action }) => {
    const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  bottom = line(start = [0mm, 0mm], end = [10mm, 0mm])
  right = line(start = [10mm, 0mm], end = [10mm, 10mm])
  top = line(start = [10mm, 10mm], end = [0mm, 10mm])
  left = line(start = [0mm, 10mm], end = [0mm, 0mm])
}
otherSketch = sketch(on = XY) {
  bottom = line(start = [20mm, 0mm], end = [30mm, 0mm])
  right = line(start = [30mm, 0mm], end = [30mm, 10mm])
  top = line(start = [30mm, 10mm], end = [20mm, 10mm])
  left = line(start = [20mm, 10mm], end = [20mm, 0mm])
}
body = extrude(region(point = [5mm, 5mm], sketch = base), length = 10mm, tagEnd = $lid)
otherBody = extrude(region(point = [25mm, 5mm], sketch = otherSketch), length = 10mm, tagEnd = $otherCap)
@(feature_tree = true)
fn finish(useOther) {
  return ${action}
}
result = finish(useOther = false)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const useOther = await getKclCommandValue(
      'true',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: useOther },
      })
    ).toMatchObject({
      message: expect.stringContaining('geometry measurements are estimated'),
    })
    expect(world.kclManager.code).toBe(source)
  })

  it.each(
    [
      { copyName: 'clone', copy: 'translate(clone(body), x = 20mm)' },
      { copyName: 'mirror', copy: 'mirror3d(body, across = YZ)[0]' },
      {
        copyName: 'pattern',
        copy: 'patternLinear3d(body, instances = 2, distance = 20mm, axis = [1, 0, 0])[1]',
      },
    ].flatMap(({ copyName, copy }) => [
      {
        copyName,
        copy,
        name: 'shell face',
        onCopy:
          'shell(copy, faces = [if useForeign { body.faces.lid } else { copy.faces.lid }], thickness = amount)',
        onOriginal:
          'shell(body, faces = [if useForeign { copy.faces.lid } else { body.faces.lid }], thickness = amount)',
      },
      {
        copyName,
        copy,
        name: 'fillet edge',
        onCopy:
          'fillet(copy, tags = [if useForeign { body.sketch.tags.bottom } else { copy.sketch.tags.bottom }], radius = amount)',
        onOriginal:
          'fillet(body, tags = [if useForeign { copy.sketch.tags.bottom } else { body.sketch.tags.bottom }], radius = amount)',
      },
    ])
  )(
    'keeps a $copyName own $name and rejects both foreign tags',
    async ({ copy, onCopy, onOriginal }) => {
      const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  bottom = line(start = [0mm, 0mm], end = [10mm, 0mm])
  right = line(start = [10mm, 0mm], end = [10mm, 10mm])
  top = line(start = [10mm, 10mm], end = [0mm, 10mm])
  left = line(start = [0mm, 10mm], end = [0mm, 0mm])
}
profile = region(point = [5mm, 5mm], sketch = base)
@(feature_tree = true)
fn finish(useForeign, useOriginalTarget, amount) {
  body = extrude(profile, length = 10mm, tagEnd = $lid)
  copy = ${copy}
  return if useOriginalTarget { ${onOriginal} } else { ${onCopy} }
}
result = finish(useForeign = false, useOriginalTarget = false, amount = 0.5mm)`
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const yes = await getKclCommandValue(
        'true',
        world.instance,
        world.rustContext
      )
      const no = await getKclCommandValue(
        'false',
        world.instance,
        world.rustContext
      )
      const amount = await getKclCommandValue(
        '1mm',
        world.instance,
        world.rustContext
      )
      const context = world.commandBarActor.getSnapshot().context
      expect(
        await edit.command.reviewValidation?.({
          ...context,
          argumentsToSubmit: {
            argument0: no,
            argument1: no,
            argument2: amount,
          },
        })
      ).toBeUndefined()
      expect(
        await edit.command.reviewValidation?.({
          ...context,
          argumentsToSubmit: {
            argument0: yes,
            argument1: no,
            argument2: amount,
          },
        })
      ).toMatchObject({
        message: expect.stringContaining('geometry measurements are estimated'),
      })
      expect(
        await edit.command.reviewValidation?.({
          ...context,
          argumentsToSubmit: {
            argument0: yes,
            argument1: yes,
            argument2: amount,
          },
        })
      ).toMatchObject({
        message: expect.stringContaining('geometry measurements are estimated'),
      })
      expect(world.kclManager.code).toBe(source)
    }
  )

  it('does not share draft edge tags between separately extruded sketch copies', async () => {
    const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  bottom = line(start = [0mm, 0mm], end = [10mm, 0mm])
  right = line(start = [10mm, 0mm], end = [10mm, 10mm])
  top = line(start = [10mm, 10mm], end = [0mm, 10mm])
  left = line(start = [0mm, 10mm], end = [0mm, 0mm])
}
profile = region(point = [5mm, 5mm], sketch = base)
copyProfile = translate(clone(profile), x = 20mm)
body = extrude(profile, length = 10mm)
copy = extrude(copyProfile, length = 10mm)
@(feature_tree = true)
fn finish(useCopy, useForeign, radius) {
  return if useCopy {
    fillet(copy, tags = [if useForeign { body.sketch.tags.bottom } else { copy.sketch.tags.bottom }], radius = radius)
  } else {
    fillet(body, tags = [if useForeign { copy.sketch.tags.bottom } else { body.sketch.tags.bottom }], radius = radius)
  }
}
result = finish(useCopy = true, useForeign = false, radius = 0.5mm)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const yes = await getKclCommandValue(
      'true',
      world.instance,
      world.rustContext
    )
    const no = await getKclCommandValue(
      'false',
      world.instance,
      world.rustContext
    )
    const radius = await getKclCommandValue(
      '1mm',
      world.instance,
      world.rustContext
    )
    const context = world.commandBarActor.getSnapshot().context
    expect(
      await edit.command.reviewValidation?.({
        ...context,
        argumentsToSubmit: { argument0: yes, argument1: no, argument2: radius },
      })
    ).toBeUndefined()
    for (const useCopy of [no, yes]) {
      expect(
        await edit.command.reviewValidation?.({
          ...context,
          argumentsToSubmit: {
            argument0: useCopy,
            argument1: yes,
            argument2: radius,
          },
        })
      ).toMatchObject({
        message: expect.stringContaining('geometry measurements are estimated'),
      })
    }
    expect(world.kclManager.code).toBe(source)
  })

  it('does not trust original profile coordinates after moving it before revolve', async () => {
    const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  bottom = line(start = [0mm, 0mm], end = [10mm, 0mm])
  right = line(start = [10mm, 0mm], end = [10mm, 10mm])
  top = line(start = [10mm, 10mm], end = [0mm, 10mm])
  left = line(start = [0mm, 10mm], end = [0mm, 0mm])
}
profile = region(point = [5mm, 5mm], sketch = base)
@(feature_tree = true)
fn makeBody(offset) {
  moved = translate(clone(profile), x = offset, global = true)
  body = revolve(moved, axis = base.left, angle = 90deg)
  return fillet(body, tags = [body.sketch.tags.right], radius = 0.2mm)
}
result = makeBody(offset = -15mm)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const offset = await getKclCommandValue(
      '-10mm',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: offset },
      })
    ).toMatchObject({
      message: expect.stringContaining('geometry measurements are estimated'),
    })
  })

  it('does not trust a moved guide as a revolve axis', async () => {
    const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  bottom = line(start = [0mm, 0mm], end = [10mm, 0mm])
  right = line(start = [10mm, 0mm], end = [10mm, 10mm])
  top = line(start = [10mm, 10mm], end = [0mm, 10mm])
  left = line(start = [0mm, 10mm], end = [0mm, 0mm])
}
profile = region(point = [5mm, 5mm], sketch = base)
@(feature_tree = true)
fn makeBody(offset) {
  guide = translate(clone(profile), x = offset, global = true)
  body = revolve(profile, axis = guide.tags.left, angle = 90deg)
  return fillet(body, tags = [body.sketch.tags.right], radius = 0.2mm)
}
result = makeBody(offset = 15mm)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const offset = await getKclCommandValue(
      '10mm',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: offset },
      })
    ).toMatchObject({
      message: expect.stringContaining('geometry measurements are estimated'),
    })
  })

  it.each([
    { index: 0, estimated: false },
    { index: 1, estimated: true },
  ])(
    'tracks transformed coordinates on pattern copy $index',
    async ({ index, estimated }) => {
      const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  bottom = line(start = [0mm, 0mm], end = [10mm, 0mm])
  right = line(start = [10mm, 0mm], end = [10mm, 10mm])
  top = line(start = [10mm, 10mm], end = [0mm, 10mm])
  left = line(start = [0mm, 10mm], end = [0mm, 0mm])
}
profile = region(point = [5mm, 5mm], sketch = base)
@(feature_tree = true)
fn makeBody(offset) {
  moved = patternLinear2d(profile, instances = 2, axis = [-1, 0], distance = offset)[${index}]
  body = revolve(moved, axis = base.left, angle = 90deg)
  return fillet(body, tags = [body.sketch.tags.right], radius = 0.2mm)
}
result = makeBody(offset = 15mm)`
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const offset = await getKclCommandValue(
        '10mm',
        world.instance,
        world.rustContext
      )
      const result = await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: offset },
      })
      if (estimated) {
        expect(result).toMatchObject({
          message: expect.stringContaining(
            'geometry measurements are estimated'
          ),
        })
      } else {
        expect(result).toBeUndefined()
      }
    }
  )

  it.each(['Y', 'base.left'] as const)(
    'keeps an offset revolve edge available for editing around %s',
    async (axis) => {
      const source = revolveAxisSource(
        axis,
        'fillet(body, tags = [body.sketch.tags.right], radius = 0.2mm)',
        'body'
      )
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const useWall = await getKclCommandValue(
        'true',
        world.instance,
        world.rustContext
      )
      expect(
        await edit.command.reviewValidation?.({
          ...world.commandBarActor.getSnapshot().context,
          argumentsToSubmit: { argument0: useWall },
        })
      ).toBeUndefined()
    }
  )

  it('keeps the offset edge available around a region tag axis', async () => {
    const source = revolveAxisSource(
      'profile.tags.left',
      'fillet(body, tags = [body.sketch.tags.right], radius = 0.2mm)',
      'body'
    )
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const useWall = await getKclCommandValue(
      'true',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: useWall },
      })
    ).toBeUndefined()
  })

  it.each(
    (['Y', 'base.left'] as const).flatMap((axis) => [
      {
        axis,
        operation: 'fillet',
        action: 'fillet(body, tags = [body.sketch.tags.left], radius = 0.2mm)',
      },
      {
        axis,
        operation: 'chamfer',
        action: 'chamfer(body, tags = [profile.tags.left], length = 0.2mm)',
      },
    ])
  )(
    'rejects $operation on the missing edge around $axis',
    async ({ axis, action }) => {
      const source = revolveAxisSource(axis, action, 'body')
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const useWall = await getKclCommandValue(
        'true',
        world.instance,
        world.rustContext
      )
      const values = { argument0: useWall }
      expect(
        await edit.command.reviewValidation?.({
          ...world.commandBarActor.getSnapshot().context,
          argumentsToSubmit: values,
        })
      ).toMatchObject({
        message: expect.stringContaining(
          'Expected an edge that still exists after the revolve'
        ),
      })
    }
  )

  it.each([
    'getBoundedEdge(body, edge = body.sketch.tags.left)',
    'body.sketch.tags.left',
  ])(
    'does not pass a missing revolve edge through blend via %s',
    async (edge) => {
      const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  bottom = line(start = [0mm, 0mm], end = [10mm, 0mm])
  right = line(start = [10mm, 0mm], end = [10mm, 10mm])
  top = line(start = [10mm, 10mm], end = [0mm, 10mm])
  left = line(start = [0mm, 10mm], end = [0mm, 0mm])
}
profile = region(point = [5mm, 5mm], sketch = base)
otherSketch = sketch(on = XZ) {
  edge = line(start = [0mm, 0mm], end = [10mm, 0mm])
}
other = extrude(otherSketch.edge, length = 10mm, bodyType = SURFACE)
@(feature_tree = true)
fn makeBody(useWall) {
  body = revolve(profile, axis = Y, angle = 90deg, bodyType = SURFACE)
  child = if useWall {
    blend([
      ${edge},
      getBoundedEdge(other, edge = other.sketch.tags.edge),
    ])
  } else { body }
  return body
}
result = makeBody(useWall = false)`
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const useWall = await getKclCommandValue(
        'true',
        world.instance,
        world.rustContext
      )
      const values = { argument0: useWall }
      expect(
        await edit.command.reviewValidation?.({
          ...world.commandBarActor.getSnapshot().context,
          argumentsToSubmit: values,
        })
      ).toMatchObject({
        message: expect.stringContaining(
          'Expected an edge that still exists after the revolve'
        ),
      })
    }
  )

  const deletedEndSource = (action: string) => `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  circle1 = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
profile = region(segments = [base.circle1])
@(feature_tree = true)
fn makeBody(removeAgain) {
  body = extrude(profile, length = 10mm)
  openBody = deleteFace(body, faces = [END])
  return if removeAgain { ${action} } else { deleteFace(openBody, faces = [START]) }
}
result = makeBody(removeAgain = false)`
  const nestedPatternSource = (
    pattern: 'linear' | 'circular',
    deleted: 'body' | 'replica',
    binding: 'replica' | 'openBody' = 'replica',
    useOriginal = true
  ) => {
    const copy =
      pattern === 'linear'
        ? `patternLinear3d(${binding}, instances = 2, distance = 10mm, axis = [1, 0, 0], useOriginal = ${useOriginal})[1]`
        : `patternCircular3d(${binding}, instances = 2, axis = Z, useOriginal = ${useOriginal})[1]`
    return `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  circle1 = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
profile = region(segments = [base.circle1])
@(feature_tree = true)
fn makeBody(removeAgain) {
  body = extrude(profile, length = 10mm)
  replica = patternLinear3d(body, instances = 2, distance = 10mm, axis = [1, 0, 0])[1]
  openBody = deleteFace(${deleted}, faces = [END])
  return if removeAgain { deleteFace(${copy}, faces = [END]) } else { deleteFace(openBody, faces = [START]) }
}
result = makeBody(removeAgain = false)`
  }
  const closedSweepSource = (path: string) => `@settings(kclVersion = 3.0)
trajectorySketch = sketch(on = XY) {
  c = circle(center = [0mm, 0mm], start = [20mm, 0mm])
}
trajectory = region(segments = [trajectorySketch.c])
profileSketch = sketch(on = XZ) {
  c = circle(center = [20mm, 0mm], start = [22mm, 0mm])
}
profile = region(segments = [profileSketch.c])
@(feature_tree = true)
fn makeBody(removeAgain) {
  body = sweep(profile, path = ${path})
  return if removeAgain { deleteFace(body, faces = [END]) } else { body }
}
result = makeBody(removeAgain = false)`

  it.each([
    {
      name: 'cap already removed from the returned body',
      source: deletedEndSource('deleteFace(openBody, faces = [END])'),
    },
    {
      name: 'cap already removed through an older binding',
      source: deletedEndSource('deleteFace(body, faces = [END])'),
    },
    {
      name: 'cap cloned after deletion',
      source: deletedEndSource('deleteFace(clone(body), faces = [END])'),
    },
    {
      name: 'cap mirrored after deletion',
      source: deletedEndSource(
        'deleteFace(mirror3d(body, across = YZ)[0], faces = [END])'
      ),
    },
    {
      name: 'cap patterned linearly after deletion',
      source: deletedEndSource(
        'deleteFace(patternLinear3d(body, instances = 2, distance = 10mm, axis = [1, 0, 0])[1], faces = [END])'
      ),
    },
    {
      name: 'cap patterned circularly after deletion',
      source: deletedEndSource(
        'deleteFace(patternCircular3d(body, instances = 2, axis = Z)[1], faces = [END])'
      ),
    },
    {
      name: 'cap shelled through an older binding',
      source: deletedEndSource('shell(body, faces = [END], thickness = 1mm)'),
    },
    {
      name: 'cap copied by a nested linear pattern from the original',
      source: nestedPatternSource('linear', 'body'),
    },
    {
      name: 'cap copied by a nested circular pattern from the original',
      source: nestedPatternSource('circular', 'body'),
    },
    {
      name: 'cap on a closed sweep region path',
      source: closedSweepSource('trajectory'),
    },
    {
      name: 'cap on a closed sweep segment path',
      source: closedSweepSource('[trajectorySketch.c]'),
    },
    {
      name: 'cap on a closed sweep sketch path',
      source: closedSweepSource('trajectorySketch'),
    },
  ])('rejects a $name', async ({ source }) => {
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const removeAgain = await getKclCommandValue(
      'true',
      world.instance,
      world.rustContext
    )
    const values = { argument0: removeAgain }
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: values,
      })
    ).toMatchObject({
      message: expect.stringContaining('Expected an end face'),
    })
  })

  it.each(
    (['linear', 'circular'] as const).flatMap((pattern) =>
      (['replica', 'openBody'] as const).flatMap((binding) =>
        [true, false].map((useOriginal) => ({ pattern, binding, useOriginal }))
      )
    )
  )(
    'uses the $binding source for a nested $pattern pattern with useOriginal=$useOriginal',
    async ({ pattern, binding, useOriginal }) => {
      const { world, operation } = await loadFunctionCall(
        nestedPatternSource(pattern, 'replica', binding, useOriginal)
      )
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const removeAgain = await getKclCommandValue(
        'true',
        world.instance,
        world.rustContext
      )
      const validation = await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: removeAgain },
      })
      if (useOriginal) {
        expect(validation).toBeUndefined()
      } else {
        expect(validation).toMatchObject({
          message: expect.stringContaining('Expected an end face'),
        })
      }
    }
  )

  it.each(
    (['linear', 'circular'] as const).flatMap((pattern) =>
      (['body', 'replica'] as const).flatMap((deleted) =>
        (deleted === 'replica'
          ? (['shell', 'extrude'] as const)
          : (['shell'] as const)
        ).map((action) => ({ pattern, deleted, action }))
      )
    )
  )(
    'keeps the $pattern replica face tag on its own body after deleting $deleted for $action',
    async ({ pattern, deleted, action }) => {
      const copy =
        pattern === 'linear'
          ? 'patternLinear3d(body, instances = 2, distance = 10mm, axis = [1, 0, 0])[1]'
          : 'patternCircular3d(body, instances = 2, axis = Z)[1]'
      const useTag =
        action === 'shell'
          ? 'shell(replica, faces = [replica.faces.lid], thickness = 1mm)'
          : 'extrude(section, to = replica.faces.lid)'
      const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  circle1 = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
profile = region(segments = [base.circle1])
section = region(segments = [base.circle1])
@(feature_tree = true)
fn makeBody(reuse) {
  body = extrude(profile, length = 10mm, tagEnd = $lid)
  replica = ${copy}
  openBody = deleteFace(${deleted}, faces = [END])
  child = if reuse { ${useTag} } else { 0 }
  return openBody
}
result = makeBody(reuse = false)`
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const reuse = await getKclCommandValue(
        'true',
        world.instance,
        world.rustContext
      )
      const validation = await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: reuse },
      })
      if (deleted === 'replica') {
        expect(validation).toMatchObject({
          message: expect.stringContaining(
            'Expected a face with the tag `lid`'
          ),
        })
      } else {
        expect(validation).toBeUndefined()
      }
    }
  )

  it('restores a source cap tag through nested pattern copies', async () => {
    const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  circle1 = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
profile = region(segments = [base.circle1])
@(feature_tree = true)
fn makeBody(useCap) {
  body = extrude(profile, length = 10mm, tagEnd = $lid)
  replica = patternLinear3d(body, instances = 2, distance = 10mm, axis = [1, 0, 0])[1]
  opened = deleteFace(replica, faces = [END])
  middle = patternLinear3d(opened, instances = 2, distance = 10mm, axis = [1, 0, 0], useOriginal = false)[1]
  copy = patternLinear3d(middle, instances = 2, distance = 10mm, axis = [1, 0, 0], useOriginal = true)[1]
  child = if useCap { shell(copy, faces = [copy.faces.lid], thickness = 1mm) } else { 0 }
  return opened
}
result = makeBody(useCap = false)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const useCap = await getKclCommandValue(
      'true',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: useCap },
      })
    ).toBeUndefined()
  })

  it('accepts a live tagged cap as an extrude-to reference', async () => {
    const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  outer = circle(center = [0mm, 0mm], start = [5mm, 0mm])
}
sectionSketch = sketch(on = XY) {
  inner = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
profile = region(segments = [base.outer])
section = region(segments = [sectionSketch.inner])
@(feature_tree = true)
fn makeBody(height) {
  body = extrude(profile, length = height, tagEnd = $lid)
  return extrude(section, to = body.faces.lid)
}
result = makeBody(height = 10mm)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const height = await getKclCommandValue(
      '15mm',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: height },
      })
    ).toBeUndefined()
  })

  it.each([
    {
      name: 'tag for a deleted cap',
      error: 'Expected a face with the tag `lid`',
      source: `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  circle1 = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
profile = region(segments = [base.circle1])
@(feature_tree = true)
fn makeBody(reuse) {
  body = extrude(profile, length = 10mm, tagEnd = $lid)
  openBody = deleteFace(body, faces = [END])
  return if reuse { shell(body, faces = [lid], thickness = 1mm) } else { openBody }
}
result = makeBody(reuse = false)`,
    },
    {
      name: 'saved face after deletion',
      error: 'Expected a face that has not been deleted',
      source: `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  circle1 = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
profile = region(segments = [base.circle1])
@(feature_tree = true)
fn makeBody(reuse) {
  body = extrude(profile, length = 10mm)
  f = faceOf(body, face = END)
  openBody = deleteFace(body, faces = [END])
  child = if reuse { sketch(on = f) { circle1 = circle(center = [0mm, 0mm], start = [1mm, 0mm]) } } else { base }
  return openBody
}
result = makeBody(reuse = false)`,
    },
    ...(
      [
        {
          name: 'startProfile on a saved face after deletion',
          sketchCall: 'startProfile(f, at = [0mm, 0mm])',
        },
        {
          name: 'circle on a saved face after deletion',
          sketchCall: 'circle(f, center = [0mm, 0mm], radius = 1mm)',
        },
      ] as const
    ).map(({ name, sketchCall }) => ({
      name,
      error: 'Expected a face that has not been deleted',
      source: `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  circle1 = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
profile = region(segments = [base.circle1])
@(feature_tree = true)
fn makeBody(reuse) {
  body = extrude(profile, length = 10mm)
  f = faceOf(body, face = END)
  openBody = deleteFace(body, faces = [END])
  child = if reuse { ${sketchCall} } else { base }
  return openBody
}
result = makeBody(reuse = false)`,
    })),
    {
      name: 'saved face used for a distance annotation after deletion',
      error: 'Expected a face that has not been deleted',
      source: `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  circle1 = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
profile = region(segments = [base.circle1])
@(feature_tree = true)
fn makeBody(reuse) {
  body = extrude(profile, length = 10mm)
  cap = faceOf(body, face = END)
  baseCap = faceOf(body, face = START)
  openBody = deleteFace(body, faces = [END])
  child = if reuse { gdt::distance(from = cap, to = baseCap, framePlane = XZ) } else { 0 }
  return openBody
}
result = makeBody(reuse = false)`,
    },
  ])('rejects a $name', async ({ source, error }) => {
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const reuse = await getKclCommandValue(
      'true',
      world.instance,
      world.rustContext
    )
    const values = { argument0: reuse }
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: values,
      })
    ).toMatchObject({ message: expect.stringContaining(error) })
  })

  it.each(
    (['fillet', 'chamfer'] as const).flatMap((treatment) =>
      (['sideFaces', 'endFaces'] as const).map((faceList) => ({
        treatment,
        faceList,
      }))
    )
  )(
    'rejects $treatment with a deleted cap in $faceList',
    async ({ treatment, faceList }) => {
      const parameter = treatment === 'fillet' ? 'radius' : 'length'
      const faces =
        faceList === 'sideFaces'
          ? 'sideFaces = [region001.tags.bottom, body.faces.lid]'
          : 'sideFaces = [region001.tags.bottom, region001.tags.right], endFaces = [body.faces.lid]'
      const source = `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  bottom = line(start = [0mm, 0mm], end = [30mm, 0mm])
  right = line(start = [30mm, 0mm], end = [30mm, 20mm])
  top = line(start = [30mm, 20mm], end = [0mm, 20mm])
  left = line(start = [0mm, 20mm], end = [0mm, 0mm])
}
region001 = region(point = [15mm, 10mm], sketch = profile)
@(feature_tree = true)
fn makeBody(reuse) {
  body = extrude(region001, length = 10mm, tagEnd = $lid)
  openBody = deleteFace(body, faces = [END])
  return if reuse { ${treatment}(openBody, edges = [{ ${faces} }], ${parameter} = 1mm) } else { openBody }
}
result = makeBody(reuse = false)`
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const reuse = await getKclCommandValue(
        'true',
        world.instance,
        world.rustContext
      )
      const values = { argument0: reuse }
      expect(
        await edit.command.reviewValidation?.({
          ...world.commandBarActor.getSnapshot().context,
          argumentsToSubmit: values,
        })
      ).toMatchObject({
        message: expect.stringContaining('Expected a face with the tag `lid`'),
      })
    }
  )

  it("does not pair a surface with another surface's bounded edge", async () => {
    const source = `@settings(kclVersion = 3.0)
firstSketch = sketch(on = XY) {
  a = line(start = [0mm, 0mm], end = [10mm, 0mm])
}
secondSketch = sketch(on = XZ) {
  b = line(start = [0mm, 0mm], end = [10mm, 0mm])
}
first = extrude(firstSketch.a, length = 10mm, bodyType = SURFACE)
second = extrude(secondSketch.b, length = 10mm, bodyType = SURFACE)
@(feature_tree = true)
fn makeBlend(useOther) {
  edge = if useOther { second.sketch.tags.b } else { first.sketch.tags.a }
  return blend([
    getBoundedEdge(first, edge = edge),
    getBoundedEdge(second, edge = second.sketch.tags.b),
  ])
}
result = makeBlend(useOther = false)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const useOther = await getKclCommandValue(
      'true',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: useOther },
      })
    ).toMatchObject({
      message: expect.stringContaining('geometry measurements are estimated'),
    })
    expect(world.kclManager.code).toBe(source)
  })

  it('does not pair a copied surface with its source edge in either direction', async () => {
    const source = `@settings(kclVersion = 3.0)
firstSketch = sketch(on = XY) {
  a = line(start = [0mm, 0mm], end = [10mm, 0mm])
}
secondSketch = sketch(on = XZ) {
  b = line(start = [0mm, 0mm], end = [10mm, 0mm])
}
first = extrude(firstSketch.a, length = 10mm, bodyType = SURFACE)
second = extrude(secondSketch.b, length = 10mm, bodyType = SURFACE)
@(feature_tree = true)
fn makeBlend(useCopy, useForeign) {
  copy = translate(clone(first), x = 20mm)
  firstEdge = if useCopy {
    getBoundedEdge(copy, edge = if useForeign { first.sketch.tags.a } else { copy.sketch.tags.a })
  } else {
    getBoundedEdge(first, edge = if useForeign { copy.sketch.tags.a } else { first.sketch.tags.a })
  }
  return blend([firstEdge, getBoundedEdge(second, edge = second.sketch.tags.b)])
}
result = makeBlend(useCopy = false, useForeign = false)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const yes = await getKclCommandValue(
      'true',
      world.instance,
      world.rustContext
    )
    const no = await getKclCommandValue(
      'false',
      world.instance,
      world.rustContext
    )
    const context = world.commandBarActor.getSnapshot().context
    expect(
      await edit.command.reviewValidation?.({
        ...context,
        argumentsToSubmit: { argument0: yes, argument1: no },
      })
    ).toBeUndefined()
    for (const useCopy of [no, yes]) {
      expect(
        await edit.command.reviewValidation?.({
          ...context,
          argumentsToSubmit: { argument0: useCopy, argument1: yes },
        })
      ).toMatchObject({
        message: expect.stringContaining('geometry measurements are estimated'),
      })
    }
    expect(world.kclManager.code).toBe(source)
  })

  it.each([
    {
      name: 'extrusion target',
      action: 'extrude(section, to = body.faces.lid)',
    },
    {
      name: 'helix axis',
      action:
        'helix(axis = { sideFaces = [region001.tags.bottom, body.faces.lid] }, radius = 2mm, revolutions = 3, angleStart = 0deg, length = 10mm)',
    },
    {
      name: 'extrusion edge target',
      action:
        'extrude(section, to = { sideFaces = [body.faces.baseCap, body.faces.lid] })',
    },
    {
      name: 'mirror edge axis',
      action:
        'mirror3d(openBody, across = { sideFaces = [region001.tags.bottom, body.faces.lid] })',
    },
    {
      name: 'mirror direct tag',
      action: 'mirror3d(openBody, across = body.faces.lid)',
    },
    {
      name: 'mirror2d edge axis',
      action: 'mirror2d(section, axis = body.faces.lid)',
    },
    {
      name: 'helix direct tag',
      action:
        'helix(axis = body.faces.lid, radius = 2mm, revolutions = 3, angleStart = 0deg, length = 10mm)',
    },
    {
      name: 'fillet direct tag',
      action: 'fillet(openBody, tags = [lid], radius = 1mm)',
    },
    {
      name: 'chamfer direct tag',
      action: 'chamfer(openBody, tags = [lid], length = 1mm)',
    },
  ])('does not use a deleted cap in a $name', async ({ action }) => {
    const source = `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  bottom = line(start = [0mm, 0mm], end = [30mm, 0mm])
  right = line(start = [30mm, 0mm], end = [30mm, 20mm])
  top = line(start = [30mm, 20mm], end = [0mm, 20mm])
  left = line(start = [0mm, 20mm], end = [0mm, 0mm])
}
region001 = region(point = [15mm, 10mm], sketch = profile)
section = region(point = [15mm, 10mm], sketch = profile)
@(feature_tree = true)
fn makeBody(reuse) {
  body = extrude(region001, length = 10mm, tagStart = $baseCap, tagEnd = $lid)
  openBody = deleteFace(body, faces = [END])
  child = if reuse { ${action} } else { 0 }
  return openBody
}
result = makeBody(reuse = false)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const reuse = await getKclCommandValue(
      'true',
      world.instance,
      world.rustContext
    )
    const values = { argument0: reuse }
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: values,
      })
    ).toMatchObject({
      message: expect.stringContaining('Expected a face with the tag `lid`'),
    })
  })

  it('allows duplicate cap entries while editing an unrelated argument', async () => {
    const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  circle1 = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
profile = region(segments = [base.circle1])
@(feature_tree = true)
fn makeBody(length) {
  body = extrude(profile, length = length)
  return deleteFace(body, faces = [END, END])
}
result = makeBody(length = 10mm)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const length = await getKclCommandValue(
      '20mm',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: length },
      })
    ).toBeUndefined()
  })

  it.each([
    { name: 'clone', copy: 'clone(body)' },
    { name: 'mirror', copy: 'mirror3d(body, across = YZ)[0]' },
    {
      name: 'linear pattern',
      copy: 'patternLinear3d(body, instances = 2, distance = 10mm, axis = [1, 0, 0])[1]',
    },
  ])('keeps caps on a $name made before deletion', async ({ copy }) => {
    const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  circle1 = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
profile = region(segments = [base.circle1])
@(feature_tree = true)
fn makeBody(length) {
  body = extrude(profile, length = length)
  copy = ${copy}
  openBody = deleteFace(body, faces = [END])
  return deleteFace(copy, faces = [END])
}
result = makeBody(length = 10mm)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const length = await getKclCommandValue(
      '20mm',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: length },
      })
    ).toBeUndefined()
  })

  it.each([
    { name: 'clone', copy: 'clone(body)' },
    { name: 'mirror', copy: 'mirror3d(body, across = YZ)[0]' },
  ])(
    'keeps a $name face tag valid when the original cap is deleted',
    async ({ copy }) => {
      const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  circle1 = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
profile = region(segments = [base.circle1])
@(feature_tree = true)
fn makeBody(useCopy) {
  body = extrude(profile, length = 10mm, tagEnd = $lid)
  copy = ${copy}
  openBody = deleteFace(body, faces = [END])
  return if useCopy { shell(copy, faces = [copy.faces.lid], thickness = 1mm) } else { openBody }
}
result = makeBody(useCopy = false)`
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const useCopy = await getKclCommandValue(
        'true',
        world.instance,
        world.rustContext
      )
      expect(
        await edit.command.reviewValidation?.({
          ...world.commandBarActor.getSnapshot().context,
          argumentsToSubmit: { argument0: useCopy },
        })
      ).toBeUndefined()
    }
  )

  it.each(
    [
      { name: 'clone', copy: 'clone(openBody)' },
      { name: 'mirror', copy: 'mirror3d(openBody, across = YZ)[0]' },
    ].flatMap(({ name, copy }) =>
      ['copy.faces.lid', 'lid'].map((face) => ({ name, copy, face }))
    )
  )('does not restore $face on a later $name', async ({ copy, face }) => {
    const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  circle1 = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
profile = region(segments = [base.circle1])
@(feature_tree = true)
fn makeBody(useCopy) {
  body = extrude(profile, length = 10mm, tagEnd = $lid)
  openBody = deleteFace(body, faces = [END])
  copy = ${copy}
  return if useCopy { shell(copy, faces = [${face}], thickness = 1mm) } else { openBody }
}
result = makeBody(useCopy = false)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const useCopy = await getKclCommandValue(
      'true',
      world.instance,
      world.rustContext
    )
    const values = { argument0: useCopy }
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: values,
      })
    ).toBeInstanceOf(Error)
  })

  it.each(
    (['linear', 'circular'] as const).flatMap((pattern) =>
      [false, true].flatMap((useOriginal) =>
        [false, true].map((copyBeforeDeletion) => ({
          pattern,
          useOriginal,
          copyBeforeDeletion,
        }))
      )
    )
  )(
    'tracks a $pattern patterned cap with useOriginal=$useOriginal and copyBeforeDeletion=$copyBeforeDeletion',
    async ({ pattern, useOriginal, copyBeforeDeletion }) => {
      const replica =
        pattern === 'linear'
          ? `patternLinear3d(sourceBody, instances = 2, distance = 40mm, axis = [1, 0, 0], useOriginal = ${useOriginal})[1]`
          : `patternCircular3d(sourceBody, instances = 2, axis = Z, useOriginal = ${useOriginal})[1]`
      const copy = `sourceBody = ${copyBeforeDeletion ? 'body' : 'openBody'}
  replica = ${replica}
  copy = clone(replica)`
      const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  circle1 = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
profile = region(segments = [base.circle1])
@(feature_tree = true)
fn makeBody(useCopy) {
  body = extrude(profile, length = 10mm, tagEnd = $lid)
  ${copyBeforeDeletion ? copy : 'openBody = deleteFace(body, faces = [END])'}
  ${copyBeforeDeletion ? 'openBody = deleteFace(body, faces = [END])' : copy}
  return if useCopy { shell(copy, faces = [copy.faces.lid], thickness = 1mm) } else { openBody }
}
result = makeBody(useCopy = false)`
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const useCopy = await getKclCommandValue(
        'true',
        world.instance,
        world.rustContext
      )
      const values = { argument0: useCopy }
      const validation = await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: values,
      })
      if (copyBeforeDeletion) {
        expect(validation).toBeUndefined()
      } else {
        expect(validation).toBeInstanceOf(Error)
      }
    }
  )

  it.each([
    {
      name: 'line and arc',
      segments: `line1 = line(start = [0mm, 0mm], end = [10mm, 0mm])
  arc1 = arc(start = [20mm, 10mm], end = [10mm, 0mm], center = [10mm, 10mm])`,
      path: '[pathSketch.line1, pathSketch.arc1]',
    },
    {
      name: 'reversed line and arc',
      segments: `line1 = line(start = [0mm, 0mm], end = [10mm, 0mm])
  arc1 = arc(start = [20mm, 10mm], end = [10mm, 0mm], center = [10mm, 10mm])`,
      path: '[pathSketch.arc1, pathSketch.line1]',
    },
    {
      name: 'control-point spline',
      segments: `spline1 = controlPointSpline(points = [[0mm, 0mm], [5mm, 10mm], [10mm, 0mm]])`,
      path: '[pathSketch.spline1]',
    },
  ])('keeps caps on an open $name sweep path', async ({ segments, path }) => {
    const source = `@settings(kclVersion = 3.0, experimentalFeatures = allow)
pathSketch = sketch(on = XY) {
  ${segments}
}
profileSketch = sketch(on = XZ) {
  c = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
profile = region(segments = [profileSketch.c])
@(feature_tree = true)
fn makeBody(offset) {
  body = sweep(profile, path = ${path}, tagEnd = $endCap)
  return body
}
result = makeBody(offset = 1mm)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const offset = await getKclCommandValue(
      '2mm',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: offset },
      })
    ).toBeUndefined()
  })

  it.each(['[rail.c]', 'rail'])(
    'does not validate a sweep along a collapsed circle with path = %s',
    async (path) => {
      const source = `@settings(kclVersion = 3.0)
profileSketch = sketch(on = XZ) {
  c = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
profile = region(segments = [profileSketch.c])
@(feature_tree = true)
fn makeBody(railRadius) {
  rail = sketch(on = XY) {
    c = circle(center = [20mm, 0mm], start = [20mm + railRadius, 0mm])
  }
  return sweep(profile, path = ${path})
}
result = makeBody(railRadius = 20mm)`
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const radius = await getKclCommandValue(
        '0mm',
        world.instance,
        world.rustContext
      )
      expect(
        await edit.command.reviewValidation?.({
          ...world.commandBarActor.getSnapshot().context,
          argumentsToSubmit: { argument0: radius },
        })
      ).toMatchObject({
        message: expect.stringContaining('Circle radius must be positive'),
      })
      expect(world.kclManager.code).toBe(source)
    }
  )

  it.each([
    {
      name: 'solved sketch circle',
      body: `base = sketch(on = XY) {
    c = circle(center = [0mm, 0mm], start = [r, 0mm])
  }
  return extrude(base.c, length = 10mm, bodyType = SURFACE)`,
    },
    {
      name: 'standalone circle',
      body: 'return circle(XY, center = [0mm, 0mm], radius = r)',
    },
  ])('does not validate a collapsed $name', async ({ body }) => {
    const source = `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn makeBody(r) {
  ${body}
}
result = makeBody(r = 2mm)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: {
          argument0: await getKclCommandValue(
            '0mm',
            world.instance,
            world.rustContext
          ),
        },
      })
    ).toMatchObject({
      message: expect.stringContaining('Circle radius must be positive'),
    })
    expect(world.kclManager.code).toBe(source)
  })

  it.each(['[rail.a]', 'rail'])(
    'does not validate a sweep along a collapsed line with path = %s',
    async (path) => {
      const source = `@settings(kclVersion = 3.0)
profileSketch = sketch(on = XZ) {
  c = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
profile = region(segments = [profileSketch.c])
@(feature_tree = true)
fn makeBody(run) {
  rail = sketch(on = XY) {
    a = line(start = [0mm, 0mm], end = [0mm, run])
  }
  return sweep(profile, path = ${path})
}
result = makeBody(run = 20mm)`
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const run = await getKclCommandValue(
        '0mm',
        world.instance,
        world.rustContext
      )
      expect(
        await edit.command.reviewValidation?.({
          ...world.commandBarActor.getSnapshot().context,
          argumentsToSubmit: { argument0: run },
        })
      ).toMatchObject({
        message: expect.stringContaining('geometry measurements are estimated'),
      })
      expect(world.kclManager.code).toBe(source)
    }
  )

  it.each([
    {
      name: 'arc segment',
      rail: 'a = arc(start = [0mm, 0mm], end = [run, run], center = [run, 0mm])',
      path: '[rail.a]',
    },
    {
      name: 'arc sketch',
      rail: 'a = arc(start = [0mm, 0mm], end = [run, run], center = [run, 0mm])',
      path: 'rail',
    },
    {
      name: 'spline segment',
      rail: 'a = controlPointSpline(points = [[0mm, 0mm], [run, run], [0mm, 0mm]])',
      path: '[rail.a]',
    },
  ])(
    'does not validate a sweep along a collapsed $name',
    async ({ rail, path }) => {
      const source = `@settings(kclVersion = 3.0, experimentalFeatures = allow)
profileSketch = sketch(on = XZ) {
  c = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
profile = region(segments = [profileSketch.c])
@(feature_tree = true)
fn makeBody(run) {
  rail = sketch(on = XY) {
    ${rail}
  }
  return sweep(profile, path = ${path})
}
result = makeBody(run = 20mm)`
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const run = await getKclCommandValue(
        '0mm',
        world.instance,
        world.rustContext
      )
      expect(
        await edit.command.reviewValidation?.({
          ...world.commandBarActor.getSnapshot().context,
          argumentsToSubmit: { argument0: run },
        })
      ).toMatchObject({
        message: expect.stringContaining('geometry measurements are estimated'),
      })
      expect(world.kclManager.code).toBe(source)
    }
  )

  it('does not trust closure of a mirrored sweep path', async () => {
    const source = `@settings(kclVersion = 3.0)
profileSketch = sketch(on = XZ) {
  c = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
profile = region(segments = [profileSketch.c])
@(feature_tree = true)
fn makeBody(endpoint) {
  rail = sketch(on = XY) {
    a = line(start = [0mm, 0mm], end = [10mm, 0mm])
    b = line(start = [10mm, 0mm], end = [endpoint, 10mm])
  }
  mirrored = mirror2d(rail, axis = Y)
  return sweep(profile, path = mirrored)
}
result = makeBody(endpoint = 20mm)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const endpoint = await getKclCommandValue(
      '5mm',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: endpoint },
      })
    ).toMatchObject({
      message: expect.stringContaining('geometry measurements are estimated'),
    })
    expect(world.kclManager.code).toBe(source)
  })

  it.each(['[pathSketch.a, pathSketch.b]', 'pathSketch'])(
    'does not validate a sweep across disconnected segments with path = %s',
    async (path) => {
      const source = `@settings(kclVersion = 3.0)
profileSketch = sketch(on = XZ) {
  c = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
profile = region(segments = [profileSketch.c])
@(feature_tree = true)
fn makeBody(gap) {
  pathSketch = sketch(on = XY) {
    a = line(start = [0mm, 0mm], end = [0mm, 10mm])
    b = line(start = [0mm, 10mm + gap], end = [0mm, 20mm])
  }
  return sweep(profile, path = ${path})
}
result = makeBody(gap = 0mm)`
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const gap = await getKclCommandValue(
        '5mm',
        world.instance,
        world.rustContext
      )
      expect(
        await edit.command.reviewValidation?.({
          ...world.commandBarActor.getSnapshot().context,
          argumentsToSubmit: { argument0: gap },
        })
      ).toMatchObject({
        message: expect.stringContaining('geometry measurements are estimated'),
      })
      expect(world.kclManager.code).toBe(source)
    }
  )

  it('does not trust a tiny sweep gap beyond the requested tolerance', async () => {
    const source = `@settings(kclVersion = 3.0)
profileSketch = sketch(on = XZ) {
  c = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
profile = region(segments = [profileSketch.c])
@(feature_tree = true)
fn makeBody(gap) {
  rail = sketch(on = XY) {
    a = line(start = [0mm, 0mm], end = [0mm, 10mm])
    b = line(start = [0mm, 10mm + gap], end = [0mm, 20mm])
  }
  return sweep(profile, path = [rail.a, rail.b], tolerance = 0.00000001mm)
}
result = makeBody(gap = 0mm)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const gap = await getKclCommandValue(
      '0.00000005mm',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: gap },
      })
    ).toMatchObject({
      message: expect.stringContaining('geometry measurements are estimated'),
    })
    expect(world.kclManager.code).toBe(source)
  })

  it('keeps a connected closed sweep path valid', async () => {
    const source = `@settings(kclVersion = 3.0)
profileSketch = sketch(on = XZ) {
  c = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
profile = region(segments = [profileSketch.c])
@(feature_tree = true)
fn makeBody(width) {
  pathSketch = sketch(on = XY) {
    a = line(start = [0mm, 0mm], end = [width, 0mm])
    b = line(start = [width, 0mm], end = [width, 10mm])
    c = line(start = [width, 10mm], end = [0mm, 10mm])
    d = line(start = [0mm, 10mm], end = [0mm, 0mm])
  }
  return sweep(profile, path = [pathSketch.a, pathSketch.b, pathSketch.c, pathSketch.d])
}
result = makeBody(width = 10mm)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const width = await getKclCommandValue(
      '12mm',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: width },
      })
    ).toBeUndefined()
  })

  it.each([
    {
      name: 'tagged full turn',
      initialTurn: '180deg',
      nextTurn: '360deg',
      body: 'return revolve(profile, axis = Y, angle = turn, tagEnd = $endCap)',
      error: 'Expected an end cap ID',
    },
    {
      name: 'computed full turn',
      initialTurn: '180deg',
      nextTurn: '(360deg / 39) * 39',
      body: 'return revolve(profile, axis = Y, angle = turn, tagEnd = $endCap)',
      error: 'Expected an end cap ID',
    },
    {
      name: 'near-full turn within tolerance',
      initialTurn: '180deg',
      nextTurn: '359.999deg',
      body: 'return revolve(profile, axis = Y, angle = turn, tolerance = 0.01mm, tagEnd = $endCap)',
      error: 'Expected an end cap ID',
    },
    {
      name: 'near-full primary turn with a negative bidirectional angle',
      initialTurn: '180deg',
      nextTurn: '359.999deg',
      body: 'return revolve(profile, axis = Y, angle = turn, bidirectionalAngle = -90deg, tolerance = 0.01mm, tagEnd = $endCap)',
      error: 'Expected an end cap ID',
    },
    {
      name: 'two-direction full turn',
      initialTurn: '90deg',
      nextTurn: '180deg',
      body: `body = revolve(profile, axis = Y, angle = turn, bidirectionalAngle = 180deg)
  return deleteFace(body, faces = [END])`,
      error: 'geometry measurements are estimated',
    },
  ])(
    'rejects a $name with a missing cap',
    async ({ initialTurn, nextTurn, body, error }) => {
      const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  circle1 = circle(center = [15mm, 0mm], start = [20mm, 0mm])
}
profile = region(segments = [base.circle1])
@(feature_tree = true)
fn makeRing(turn) {
  ${body}
}
result = makeRing(turn = ${initialTurn})`
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const turn = await getKclCommandValue(
        nextTurn,
        world.instance,
        world.rustContext
      )
      const values = { argument0: turn }
      expect(
        await edit.command.reviewValidation?.({
          ...world.commandBarActor.getSnapshot().context,
          argumentsToSubmit: values,
        })
      ).toMatchObject({ message: expect.stringContaining(error) })
      expect(world.kclManager.code).toBe(source)
    }
  )

  it('keeps the cap on a near-full bidirectional revolve', async () => {
    const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  c = circle(center = [1500mm, 0mm], start = [1520mm, 0mm])
}
profile = region(segments = [base.c])
@(feature_tree = true)
fn makeRing(turn) {
  return revolve(profile, axis = Y, angle = turn, bidirectionalAngle = 90deg, tolerance = 0.01mm, tagEnd = $endCap)
}
result = makeRing(turn = 180deg)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const turn = await getKclCommandValue(
      '269.995deg',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: turn },
      })
    ).toBeUndefined()
    expect(world.kclManager.code).toBe(source)
  })

  it.each(['90deg', '90.001deg'])(
    'does not validate canceling revolve angles at %s',
    async (turnExpression) => {
      const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  c = circle(center = [15mm, 0mm], start = [20mm, 0mm])
}
profile = region(segments = [base.c])
@(feature_tree = true)
fn makeRing(turn) {
  return revolve(profile, axis = Y, angle = turn, bidirectionalAngle = -90deg, tolerance = 0.01mm)
}
result = makeRing(turn = 180deg)`
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const turn = await getKclCommandValue(
        turnExpression,
        world.instance,
        world.rustContext
      )
      expect(
        await edit.command.reviewValidation?.({
          ...world.commandBarActor.getSnapshot().context,
          argumentsToSubmit: { argument0: turn },
        })
      ).toMatchObject({
        message: expect.stringContaining(
          'combined revolve angle is zero within tolerance'
        ),
      })
      expect(world.kclManager.code).toBe(source)
    }
  )

  it('does not validate a near-zero revolve angle without a second angle', async () => {
    const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  c = circle(center = [15mm, 0mm], start = [20mm, 0mm])
}
profile = region(segments = [base.c])
@(feature_tree = true)
fn makeRing(turn) {
  return revolve(profile, axis = Y, angle = turn, tolerance = 0.01mm)
}
result = makeRing(turn = 90deg)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const turn = await getKclCommandValue(
      '0.005deg',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: turn },
      })
    ).toMatchObject({
      message: expect.stringContaining(
        'combined revolve angle is zero within tolerance'
      ),
    })
    expect(world.kclManager.code).toBe(source)
  })

  it('rejects a face edit that treats a curved wall as planar', async () => {
    const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  circle1 = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
profile = region(segments = [base.circle1])
@(feature_tree = true)
fn makeBody(useWall) {
  body = extrude(profile, length = 10mm)
  child = if useWall { faceOf(body, face = body.sketch.tags.circle1) } else { faceOf(body, face = END) }
  return body
}
result = makeBody(useWall = false)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const useWall = await getKclCommandValue(
      'true',
      world.instance,
      world.rustContext
    )
    const values = { argument0: useWall }
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: values,
      })
    ).toMatchObject({ message: expect.stringContaining('non-planar surface') })
  })

  it('rejects a sketch on a wall made non-planar by twist', async () => {
    const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  bottom = line(start = [0mm, 0mm], end = [10mm, 0mm])
  right = line(start = [10mm, 0mm], end = [10mm, 10mm])
  top = line(start = [10mm, 10mm], end = [0mm, 10mm])
  left = line(start = [0mm, 10mm], end = [0mm, 0mm])
}
profile = region(point = [5mm, 5mm], sketch = base)
@(feature_tree = true)
fn makeBody(twist) {
  body = extrude(profile, length = 10mm, twistAngle = twist)
  wallSketch = sketch(on = faceOf(body, face = body.sketch.tags.right)) {
    circle1 = circle(center = [0mm, 0mm], start = [1mm, 0mm])
  }
  return body
}
result = makeBody(twist = 0deg)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const twist = await getKclCommandValue(
      '90deg',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: twist },
      })
    ).toMatchObject({
      message: expect.stringContaining('non-planar surface'),
    })
  })

  it.each([
    {
      name: 'zero length',
      options: 'length = height',
      initial: '10mm',
      changed: '0mm',
      rejects: true,
    },
    {
      name: 'canceling opposite length',
      options: 'length = height, bidirectionalLength = -10mm',
      initial: '5mm',
      changed: '10mm',
      rejects: true,
    },
    {
      name: 'zero twist length',
      options: 'length = height, twistAngle = 90deg',
      initial: '10mm',
      changed: '0mm',
      rejects: true,
    },
    {
      name: 'negative length',
      options: 'length = height',
      initial: '10mm',
      changed: '-5mm',
      rejects: false,
    },
  ])(
    'handles $name extrusion in a draft',
    async ({ options, initial, changed, rejects }) => {
      const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  c = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
profile = region(segments = [base.c])
@(feature_tree = true)
fn makeBody(height) {
  return extrude(profile, ${options})
}
result = makeBody(height = ${initial})`
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const height = await getKclCommandValue(
        changed,
        world.instance,
        world.rustContext
      )
      const validation = await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: height },
      })
      if (rejects) {
        expect(validation).toMatchObject({
          message: expect.stringContaining('Extrusion height cannot be zero'),
        })
      } else {
        expect(validation).toBeUndefined()
      }
      expect(world.kclManager.code).toBe(source)
    }
  )

  it('does not validate a tapered extrusion without profile bounds', async () => {
    const source = `@settings(kclVersion = 3.0, experimentalFeatures = allow)
base = sketch(on = XY) {
  c = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
profile = region(segments = [base.c])
@(feature_tree = true)
fn makeBody(angle) {
  return extrude(profile, length = 10mm, draftAngle = angle)
}
result = makeBody(angle = 5deg)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const review = async (value: string) =>
      edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: {
          argument0: await getKclCommandValue(
            value,
            world.instance,
            world.rustContext
          ),
        },
      })
    expect(await review('60deg')).toMatchObject({
      message: expect.stringContaining('geometry measurements are estimated'),
    })
    expect(await review('0deg')).toBeUndefined()
    expect(world.kclManager.code).toBe(source)
  })

  it.each([
    { z: 0, x: '0', rejects: true },
    { z: 1, x: '0', rejects: true },
    { z: 1, x: '2', rejects: false },
  ])(
    'handles an extrusion reference axis [$x, 0, $z]',
    async ({ z, x, rejects }) => {
      const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  c = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
profile = region(segments = [base.c])
@(feature_tree = true)
fn makeBody(x) {
  return extrude(profile, to = { direction = [x, 0, ${z}], origin = [0mm, 0mm, 10mm] })
}
result = makeBody(x = 1)`
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const value = await getKclCommandValue(
        x,
        world.instance,
        world.rustContext
      )
      const validation = await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: value },
      })
      if (rejects) {
        expect(validation).toMatchObject({
          message: expect.stringContaining(
            'Extrusion reference axis cannot be'
          ),
        })
      } else {
        expect(validation).toBeUndefined()
      }
      expect(world.kclManager.code).toBe(source)
    }
  )

  it.each([
    { name: 'point', reference: '[10mm, 5mm, h]' },
    {
      name: 'axis',
      reference: '{ direction = [1, 0, 0], origin = [10mm, 5mm, h] }',
    },
  ])(
    'rejects an extrusion to a $name on the sketch plane',
    async ({ reference }) => {
      const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  c = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
profile = region(segments = [base.c])
@(feature_tree = true)
fn makeBody(h) {
  return extrude(profile, to = ${reference})
}
result = makeBody(h = 10mm)`
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const review = async (value: string) =>
        edit.command.reviewValidation?.({
          ...world.commandBarActor.getSnapshot().context,
          argumentsToSubmit: {
            argument0: await getKclCommandValue(
              value,
              world.instance,
              world.rustContext
            ),
          },
        })
      expect(await review('0mm')).toMatchObject({
        message: expect.stringContaining(
          'Extrusion reference is on the sketch plane'
        ),
      })
      expect(await review('20mm')).toBeUndefined()
      expect(world.kclManager.code).toBe(source)
    }
  )

  it.each([
    {
      name: 'coincident target plane',
      body: 'return extrude(profile, to = offsetPlane(XY, offset = h))',
      changed: '0mm',
      message: 'Extrusion reference is on the sketch plane',
      valid: '20mm',
    },
    {
      name: 'coincident target sketch',
      body: `target = circle(offsetPlane(XY, offset = h), center = [0mm, 0mm], radius = 3mm)
  return extrude(profile, to = target)`,
      changed: '0mm',
      message: 'Extrusion reference is on the sketch plane',
      valid: '20mm',
    },
    {
      name: 'tilted axis through the profile',
      body: 'return extrude(profile, to = { origin = [1mm, 0mm, h], direction = [1, 0, 1] })',
      changed: '1mm',
      message: 'geometry measurements are estimated',
      valid: undefined,
    },
    {
      name: 'point on a translated profile',
      body: 'moved = translate(profile, z = 5mm, global = true)\n  return extrude(moved, to = [0mm, 0mm, h])',
      changed: '5mm',
      message: 'geometry measurements are estimated',
      valid: undefined,
    },
  ])(
    'does not validate extrusion to a $name',
    async ({ body, changed, message, valid }) => {
      const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  c = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
profile = region(segments = [base.c])
@(feature_tree = true)
fn makeBody(h) {
  ${body}
}
result = makeBody(h = 10mm)`
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const review = async (value: string) =>
        edit.command.reviewValidation?.({
          ...world.commandBarActor.getSnapshot().context,
          argumentsToSubmit: {
            argument0: await getKclCommandValue(
              value,
              world.instance,
              world.rustContext
            ),
          },
        })
      expect(await review(changed)).toMatchObject({
        message: expect.stringContaining(message),
      })
      if (valid) expect(await review(valid)).toBeUndefined()
      expect(world.kclManager.code).toBe(source)
    }
  )

  it('does not trust a loft wall inferred from only its first section', async () => {
    const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  bottom = line(start = [0mm, 0mm], end = [10mm, 0mm])
  right = line(start = [10mm, 0mm], end = [10mm, 10mm])
  top = line(start = [10mm, 10mm], end = [0mm, 10mm])
  left = line(start = [0mm, 10mm], end = [0mm, 0mm])
}
middle = sketch(on = offsetPlane(XY, offset = 10mm)) {
  bottom = line(start = [0mm, 0mm], end = [12mm, 0mm])
  right = line(start = [12mm, 0mm], end = [12mm, 10mm])
  top = line(start = [12mm, 10mm], end = [0mm, 10mm])
  left = line(start = [0mm, 10mm], end = [0mm, 0mm])
}
top = sketch(on = offsetPlane(XY, offset = 20mm)) {
  bottom = line(start = [0mm, 0mm], end = [10mm, 0mm])
  right = line(start = [10mm, 0mm], end = [10mm, 10mm])
  top = line(start = [10mm, 10mm], end = [0mm, 10mm])
  left = line(start = [0mm, 10mm], end = [0mm, 0mm])
}
body = loft([
  region(point = [5mm, 5mm], sketch = base),
  region(point = [6mm, 5mm], sketch = middle),
  region(point = [5mm, 5mm], sketch = top),
])
@(feature_tree = true)
fn finish(useWall) {
  selected = if useWall { faceOf(body, face = body.sketch.tags.right) } else { faceOf(body, face = END) }
  child = sketch(on = selected) {
    circle1 = circle(center = [0mm, 0mm], start = [1mm, 0mm])
  }
  return body
}
result = finish(useWall = false)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const useWall = await getKclCommandValue(
      'true',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: useWall },
      })
    ).toMatchObject({
      message: expect.stringContaining('non-planar surface'),
    })
    expect(world.kclManager.code).toBe(source)
  })

  it('does not validate a loft degree at the section count', async () => {
    const source = `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn makeBody(degree) {
  a = circle(XY, center = [0mm, 0mm], radius = 5mm)
  b = circle(offsetPlane(XY, offset = 10mm), center = [0mm, 0mm], radius = 3mm)
  c = circle(offsetPlane(XY, offset = 20mm), center = [0mm, 0mm], radius = 4mm)
  return loft([a, b, c], vDegree = degree)
}
result = makeBody(degree = 2)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const review = async (value: string) =>
      edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: {
          argument0: await getKclCommandValue(
            value,
            world.instance,
            world.rustContext
          ),
        },
      })
    expect(await review('3')).toMatchObject({
      message: expect.stringContaining('Loft degree must be less'),
    })
    expect(await review('1')).toBeUndefined()
    expect(world.kclManager.code).toBe(source)
  })

  it('rejects a twisted wall reached through body.faces', async () => {
    const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  right = line(start = [10mm, 0mm], end = [10mm, 10mm])
}
@(feature_tree = true)
fn makeWall(twist) {
  body = extrude(base.right, length = 10mm, twistAngle = twist, bodyType = SURFACE)
  wallSketch = sketch(on = faceOf(body, face = body.faces.right)) {
    circle1 = circle(center = [0mm, 0mm], start = [1mm, 0mm])
  }
  return body
}
result = makeWall(twist = 0deg)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const twist = await getKclCommandValue(
      '90deg',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: twist },
      })
    ).toMatchObject({
      message: expect.stringContaining('non-planar surface'),
    })
  })

  it('rejects a sketch on a wall swept around a curved path', async () => {
    const source = `@settings(kclVersion = 3.0)
straightPath = sketch(on = XY) {
  line1 = line(start = [20mm, 0mm], end = [20mm, 10mm])
}
roundPath = sketch(on = XY) {
  circle1 = circle(center = [0mm, 0mm], start = [20mm, 0mm])
}
profileSketch = sketch(on = XZ) {
  bottom = line(start = [18mm, -2mm], end = [22mm, -2mm])
  right = line(start = [22mm, -2mm], end = [22mm, 2mm])
  top = line(start = [22mm, 2mm], end = [18mm, 2mm])
  left = line(start = [18mm, 2mm], end = [18mm, -2mm])
}
profile = region(point = [20mm, 0mm], sketch = profileSketch)
@(feature_tree = true)
fn makeBody(useRoundPath) {
  path = if useRoundPath { roundPath } else { straightPath }
  body = sweep(profile, path = path)
  wallSketch = sketch(on = faceOf(body, face = body.sketch.tags.right)) {
    circle1 = circle(center = [0mm, 0mm], start = [1mm, 0mm])
  }
  return body
}
result = makeBody(useRoundPath = false)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const useRoundPath = await getKclCommandValue(
      'true',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: useRoundPath },
      })
    ).toMatchObject({
      message: expect.stringContaining('non-planar surface'),
    })
  })

  it.each([
    { face: 'right', planar: false },
    { face: 'top', planar: true },
  ])('checks the swept $face face of a revolve', async ({ face, planar }) => {
    const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  bottom = line(start = [0mm, 0mm], end = [10mm, 0mm])
  right = line(start = [10mm, 0mm], end = [10mm, 10mm])
  top = line(start = [10mm, 10mm], end = [0mm, 10mm])
  left = line(start = [0mm, 10mm], end = [0mm, 0mm])
}
profile = region(segments = [base.bottom])
@(feature_tree = true)
fn makeBody(useFace) {
  body = revolve(profile, axis = Y, angle = 180deg)
  child = if useFace { faceOf(body, face = body.sketch.tags.${face}) } else { faceOf(body, face = END) }
  return body
}
result = makeBody(useFace = false)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const useFace = await getKclCommandValue(
      'true',
      world.instance,
      world.rustContext
    )
    const result = await edit.command.reviewValidation?.({
      ...world.commandBarActor.getSnapshot().context,
      argumentsToSubmit: { argument0: useFace },
    })
    if (planar) {
      expect(result).toBeUndefined()
    } else {
      expect(result).toMatchObject({
        message: expect.stringContaining('non-planar surface'),
      })
    }
  })

  it.each(
    [
      { name: 'selected segment', region: 'region(segments = [base.circle1])' },
      {
        name: 'query point',
        region: 'region(point = [0mm, 0mm], sketch = base)',
      },
    ].flatMap(({ name, region }) =>
      (['faceOf', 'fillet', 'chamfer', 'filletTag', 'chamferTag'] as const).map(
        (action) => ({
          name,
          region,
          action,
        })
      )
    )
  )(
    'does not use a detached line as a $name region face in $action',
    async ({ name, region, action }) => {
      const useFace =
        action === 'faceOf'
          ? 'faceOf(body, face = body.sketch.tags.unrelated)'
          : action.endsWith('Tag')
            ? `${action.startsWith('fillet') ? 'fillet' : 'chamfer'}(body, tags = [profile.tags.unrelated], ${action.startsWith('fillet') ? 'radius' : 'length'} = 0.2mm)`
            : `${action}(body, edges = [{ sideFaces = [body.sketch.tags.unrelated, body.faces.lid] }], ${action === 'fillet' ? 'radius' : 'length'} = 1mm)`
      const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  circle1 = circle(center = [0mm, 0mm], start = [2mm, 0mm])
  unrelated = line(start = [5mm, 0mm], end = [6mm, 0mm])
}
profile = ${region}
@(feature_tree = true)
fn makeBody(useWall) {
  body = extrude(profile, length = 10mm, tagEnd = $lid)
  child = if useWall { ${useFace} } else { faceOf(body, face = END) }
  return body
}
result = makeBody(useWall = false)`
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const useWall = await getKclCommandValue(
        'true',
        world.instance,
        world.rustContext
      )
      const values = { argument0: useWall }
      expect(
        await edit.command.reviewValidation?.({
          ...world.commandBarActor.getSnapshot().context,
          argumentsToSubmit: values,
        })
      ).toMatchObject({
        message: expect.stringContaining(
          name === 'query point'
            ? 'geometry measurements are estimated'
            : 'Cannot verify the region face'
        ),
      })
    }
  )

  it.each(['fillet', 'chamfer'] as const)(
    'keeps the selected circle tag available to %s',
    async (action) => {
      const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  circle1 = circle(center = [0mm, 0mm], start = [2mm, 0mm])
  unrelated = line(start = [5mm, 0mm], end = [6mm, 0mm])
}
profile = region(segments = [base.circle1])
@(feature_tree = true)
fn makeBody(useWall) {
  body = extrude(profile, length = 10mm)
  child = if useWall { ${action}(body, tags = [profile.tags.circle1], ${action === 'fillet' ? 'radius' : 'length'} = 0.2mm) } else { 0 }
  return body
}
result = makeBody(useWall = false)`
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const useWall = await getKclCommandValue(
        'true',
        world.instance,
        world.rustContext
      )
      expect(
        await edit.command.reviewValidation?.({
          ...world.commandBarActor.getSnapshot().context,
          argumentsToSubmit: { argument0: useWall },
        })
      ).toBeUndefined()
    }
  )

  it.each(['segments', 'point'] as const)(
    'allows a fillet on a single circle selected by %s',
    async (selection) => {
      const region =
        selection === 'segments'
          ? 'region(segments = [base.circle1])'
          : 'region(point = [0mm, 0mm], sketch = base)'
      const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  circle1 = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
profile = ${region}
@(feature_tree = true)
fn makeBody(useWall) {
  body = extrude(profile, length = 10mm)
  child = if useWall { fillet(body, tags = [profile.tags.circle1], radius = 0.2mm) } else { body }
  return body
}
result = makeBody(useWall = false)`
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const useWall = await getKclCommandValue(
        'true',
        world.instance,
        world.rustContext
      )
      expect(
        await edit.command.reviewValidation?.({
          ...world.commandBarActor.getSnapshot().context,
          argumentsToSubmit: { argument0: useWall },
        })
      ).toBeUndefined()
    }
  )

  it.each(
    (['point', 'segments'] as const).flatMap((selection) =>
      [true, false].map((lookUpSide) => ({ selection, lookUpSide }))
    )
  )(
    'rejects a $selection region with a pen move across a gap and side lookup $lookUpSide',
    async ({ selection, lookUpSide }) => {
      const region =
        selection === 'point'
          ? 'region(point = [5mm, 5mm], sketch = base)'
          : 'region(segments = [base.bottom, base.right])'
      const source = `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn makeBody(gap) {
  base = sketch(on = XY) {
    bottom = line(start = [0mm, 0mm], end = [10mm, 0mm])
    right = line(start = [10mm, gap], end = [10mm, 10mm])
    top = line(start = [10mm, 10mm], end = [0mm, 10mm])
    left = line(start = [0mm, 10mm], end = [0mm, 0mm])
  }
  profile = ${region}
  body = extrude(profile, length = 10mm)
  selected = ${lookUpSide ? 'faceOf(body, face = body.sketch.tags.right)' : 'body'}
  return body
}
result = makeBody(gap = 0mm)`
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const gap = await getKclCommandValue(
        '1mm',
        world.instance,
        world.rustContext
      )
      const values = { argument0: gap }
      expect(
        await edit.command.reviewValidation?.({
          ...world.commandBarActor.getSnapshot().context,
          argumentsToSubmit: values,
        })
      ).toMatchObject({
        message: expect.stringContaining('geometry measurements are estimated'),
      })
    }
  )

  it.each(
    (['point', 'segments'] as const).flatMap((selection) =>
      [true, false].map((lookUpSide) => ({ selection, lookUpSide }))
    )
  )(
    'rejects a zero-area $selection region with side lookup $lookUpSide',
    async ({ selection, lookUpSide }) => {
      const region =
        selection === 'point'
          ? 'region(point = [5mm, 2mm], sketch = base)'
          : 'region(segments = [base.bottom, base.right])'
      const source = `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn makeBody(height) {
  base = sketch(on = XY) {
    bottom = line(start = [0mm, 0mm], end = [10mm, 0mm])
    right = line(start = [10mm, 0mm], end = [5mm, height])
    left = line(start = [5mm, height], end = [0mm, 0mm])
  }
  profile = ${region}
  body = extrude(profile, length = 10mm)
  selected = ${lookUpSide ? 'faceOf(body, face = body.sketch.tags.bottom)' : 'body'}
  return body
}
result = makeBody(height = 10mm)`
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const height = await getKclCommandValue(
        '0mm',
        world.instance,
        world.rustContext
      )
      const values = { argument0: height }
      expect(
        await edit.command.reviewValidation?.({
          ...world.commandBarActor.getSnapshot().context,
          argumentsToSubmit: values,
        })
      ).toMatchObject({
        message: expect.stringContaining('collapsed boundary'),
      })
    }
  )

  it.each([
    {
      name: 'zero-radius circle',
      profile: `circle1 = circle(center = [0mm, 0mm], start = [size, 0mm])`,
      region: 'region(segments = [base.circle1])',
      expected: 'Circle radius must be positive',
    },
    {
      name: 'zero-radius circle with an unrelated line',
      profile: `circle1 = circle(center = [0mm, 0mm], start = [size, 0mm])
    unrelated = line(start = [5mm, 0mm], end = [6mm, 0mm])`,
      region: 'region(segments = [base.circle1])',
      expected: 'Circle radius must be positive',
    },
    {
      name: 'collinear quadrilateral',
      profile: `bottom = line(start = [0mm, 0mm], end = [10mm, 0mm])
    right = line(start = [10mm, 0mm], end = [8mm, size])
    top = line(start = [8mm, size], end = [3mm, size])
    left = line(start = [3mm, size], end = [0mm, 0mm])`,
      region: 'region(point = [5mm, 1mm], sketch = base)',
      expected: 'collapsed boundary',
    },
  ])(
    'rejects a bare extrusion of a $name',
    async ({ profile, region, expected }) => {
      const source = `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn makeBody(size) {
  base = sketch(on = XY) {
    ${profile}
  }
  body = extrude(${region}, length = 10mm)
  return body
}
result = makeBody(size = 2mm)`
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const size = await getKclCommandValue(
        '0mm',
        world.instance,
        world.rustContext
      )
      const values = { argument0: size }
      expect(
        await edit.command.reviewValidation?.({
          ...world.commandBarActor.getSnapshot().context,
          argumentsToSubmit: values,
        })
      ).toMatchObject({
        message: expect.stringContaining(expected),
      })
    }
  )

  it('rejects a collapsed hole in a selected outer circle', async () => {
    const source = `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn makeBody(holeRadius) {
  base = sketch(on = XY) {
    outer = circle(center = [0mm, 0mm], start = [5mm, 0mm])
    inner = circle(center = [0mm, 0mm], start = [holeRadius, 0mm])
  }
  profile = region(segments = [base.outer])
  return extrude(profile, length = 10mm)
}
result = makeBody(holeRadius = 2mm)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const input = async (value: string) => ({
      argument0: await getKclCommandValue(
        value,
        world.instance,
        world.rustContext
      ),
    })
    const context = world.commandBarActor.getSnapshot().context
    expect(
      await edit.command.reviewValidation?.({
        ...context,
        argumentsToSubmit: await input('3mm'),
      })
    ).toBeUndefined()
    const collapsed = await input('0mm')
    expect(
      await edit.command.reviewValidation?.({
        ...context,
        argumentsToSubmit: collapsed,
      })
    ).toMatchObject({
      message: expect.stringContaining('Circle radius must be positive'),
    })
    expect(
      await edit.command.reviewValidation?.({
        ...context,
        argumentsToSubmit: await input('6mm'),
      })
    ).toMatchObject({
      message: expect.stringContaining('geometry measurements are estimated'),
    })
    const collapsedSource = source.replace(
      'makeBody(holeRadius = 2mm)',
      'makeBody(holeRadius = 0mm)'
    )
    await expect(
      enginelessExecutor(
        assertParse(collapsedSource, world.instance),
        world.rustContext,
        false
      )
    ).resolves.toBeDefined()
  })

  it.each([
    {
      name: 'a point outside the closed region',
      initial: '10mm',
      edited: '1mm',
      expected: 'outside the closed boundary',
      body: `base = sketch(on = XY) {
    bottom = line(start = [0mm, 0mm], end = [10mm, 0mm])
    right = line(start = [10mm, 0mm], end = [5mm, value])
    left = line(start = [5mm, value], end = [0mm, 0mm])
  }
  profile = region(point = [5mm, 2mm], sketch = base)`,
    },
    {
      name: 'segments from different sketches',
      initial: 'false',
      edited: 'true',
      expected: 'different sketches',
      body: `base = sketch(on = XY) {
    bottom = line(start = [0mm, 0mm], end = [10mm, 0mm])
    right = line(start = [10mm, 0mm], end = [10mm, 10mm])
    top = line(start = [10mm, 10mm], end = [0mm, 10mm])
    left = line(start = [0mm, 10mm], end = [0mm, 0mm])
  }
  remote = sketch(on = XY) {
    unrelated = line(start = [80mm, 0mm], end = [90mm, 0mm])
  }
  second = if value { remote.unrelated } else { base.right }
  profile = region(segments = [base.bottom, second])`,
    },
    {
      name: 'a single open segment',
      initial: 'false',
      edited: 'true',
      expected: 'single selected segment must form a closed loop',
      body: `base = sketch(on = XY) {
    bottom = line(start = [0mm, 0mm], end = [10mm, 0mm])
  }
  closed = sketch(on = XY) {
    circle1 = circle(center = [0mm, 0mm], start = [5mm, 0mm])
  }
  profile = if value { region(segments = [base.bottom]) } else { region(segments = [closed.circle1]) }`,
    },
    {
      name: 'an impossible intersection index',
      initial: '0',
      edited: '99',
      expected: 'intersectionIndex',
      body: `base = sketch(on = XY) {
    bottom = line(start = [0mm, 0mm], end = [10mm, 0mm])
    right = line(start = [10mm, 0mm], end = [10mm, 10mm])
    top = line(start = [10mm, 10mm], end = [0mm, 10mm])
    left = line(start = [0mm, 10mm], end = [0mm, 0mm])
  }
  profile = region(segments = [base.bottom, base.right], intersectionIndex = value)`,
    },
  ])('rejects $name', async ({ initial, edited, expected, body }) => {
    const source = `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn makeBody(value) {
  ${body}
  result = extrude(profile, length = 10mm)
  return result
}
answer = makeBody(value = ${initial})`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const value = await getKclCommandValue(
      edited,
      world.instance,
      world.rustContext
    )
    const values = { argument0: value }
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: values,
      })
    ).toMatchObject({ message: expect.stringContaining(expected) })
  })

  it.each([0, 1000000])(
    'accepts a single selected edge from a small closed profile at %s mm',
    async (offset) => {
      const end = offset + 0.005
      const source = `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn makeBody(depth) {
  base = sketch(on = XY) {
    bottom = line(start = [${offset}mm, ${offset}mm], end = [${end}mm, ${offset}mm])
    right = line(start = [${end}mm, ${offset}mm], end = [${end}mm, ${end}mm])
    top = line(start = [${end}mm, ${end}mm], end = [${offset}mm, ${end}mm])
    left = line(start = [${offset}mm, ${end}mm], end = [${offset}mm, ${offset}mm])
  }
  profile = region(segments = [base.bottom])
  return extrude(profile, length = depth)
}
answer = makeBody(depth = 10mm)`
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const depth = await getKclCommandValue(
        '20mm',
        world.instance,
        world.rustContext
      )
      expect(
        await edit.command.reviewValidation?.({
          ...world.commandBarActor.getSnapshot().context,
          argumentsToSubmit: { argument0: depth },
        })
      ).toBeUndefined()
    }
  )

  it.each([
    {
      name: 'nonintersecting',
      selected: 'base.top',
      expected: 'do not intersect',
    },
    { name: 'construction', selected: 'base.guide', expected: 'construction' },
  ])('rejects a $name segment pair', async ({ selected, expected }) => {
    const source = `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn makeBody(useOther) {
  base = sketch(on = XY) {
    bottom = line(start = [0mm, 0mm], end = [10mm, 0mm])
    right = line(start = [10mm, 0mm], end = [10mm, 10mm])
    top = line(start = [10mm, 10mm], end = [0mm, 10mm])
    left = line(start = [0mm, 10mm], end = [0mm, 0mm])
    guide = line(start = [-1mm, 0mm], end = [-1mm, 10mm], construction = true)
  }
  second = if useOther { ${selected} } else { base.right }
  profile = region(segments = [base.bottom, second])
  return extrude(profile, length = 10mm)
}
answer = makeBody(useOther = false)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const useOther = await getKclCommandValue(
      'true',
      world.instance,
      world.rustContext
    )
    const values = { argument0: useOther }
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: values,
      })
    ).toMatchObject({ message: expect.stringContaining(expected) })
  })

  it.each([
    {
      name: 'circle',
      paths: 'circle1 = circle(center = [50cm, 50cm], start = [60cm, 50cm])',
    },
    {
      name: 'square',
      paths: `bottom = line(start = [40cm, 40cm], end = [60cm, 40cm])
    right = line(start = [60cm, 40cm], end = [60cm, 60cm])
    top = line(start = [60cm, 60cm], end = [40cm, 60cm])
    left = line(start = [40cm, 60cm], end = [40cm, 40cm])`,
    },
  ])('checks region point units in a $name', async ({ paths }) => {
    const source = `@settings(kclVersion = 3.0, defaultLengthUnit = cm)
@(feature_tree = true)
fn makeBody(value) {
  base = sketch(on = XY) {
    ${paths}
  }
  profile = region(point = [value, value], sketch = base)
  return extrude(profile, length = 10cm)
}
answer = makeBody(value = 50cm)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const valid = await getKclCommandValue(
      '55cm',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: valid },
      })
    ).toBeUndefined()
    const invalid = await getKclCommandValue(
      '5cm',
      world.instance,
      world.rustContext
    )
    const values = { argument0: invalid }
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: values,
      })
    ).toMatchObject({
      message: expect.stringContaining('outside the closed boundary'),
    })
  })

  it('does not trust side faces from a self-crossing region', async () => {
    const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  diagonal1 = line(start = [0mm, 0mm], end = [20mm, 20mm])
  top = line(start = [20mm, 20mm], end = [0mm, 20mm])
  diagonal2 = line(start = [0mm, 20mm], end = [20mm, 0mm])
  bottom = line(start = [20mm, 0mm], end = [0mm, 0mm])
}
profile = region(point = [10mm, 15mm], sketch = base)
@(feature_tree = true)
fn makeBody(useBottom) {
  body = extrude(profile, length = 10mm)
  child = if useBottom { faceOf(body, face = body.sketch.tags.bottom) } else { faceOf(body, face = END) }
  return body
}
result = makeBody(useBottom = false)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const useBottom = await getKclCommandValue(
      'true',
      world.instance,
      world.rustContext
    )
    const values = { argument0: useBottom }
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: values,
      })
    ).toMatchObject({
      message: expect.stringContaining('geometry measurements are estimated'),
    })
  })

  it('allows a call edit alongside fillet refactor metadata', async () => {
    const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  line1 = line(start = [0mm, 0mm], end = [10mm, 0mm])
  line2 = line(start = [10mm, 0mm], end = [10mm, 10mm])
  line3 = line(start = [10mm, 10mm], end = [0mm, 10mm])
  line4 = line(start = [0mm, 10mm], end = [0mm, 0mm])
}
profile = region(point = [5mm, 5mm], sketch = base)
body = extrude(profile, length = 10mm)
rounded = fillet(body, radius = 1mm, tags = [profile.tags.line1])
@(feature_tree = true)
fn post(height) { return height }
answer = post(height = 10mm)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const height = await getKclCommandValue(
      '20mm',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: height },
      })
    ).toBeUndefined()
    expect(world.kclManager.code).toBe(source)
  })

  it('allows a call edit alongside extrusion direction metadata', async () => {
    const source = `@settings(kclVersion = 3.0)
sketch002 = sketch(on = XY) {
  line1 = line(start = [0mm, 0mm], end = [10mm, 0mm])
  line2 = line(start = [10mm, 0mm], end = [10mm, 10mm])
}
sheet = extrude(sketch002.line2, length = 5mm, bodyType = SURFACE, direction = sketch002.line1)
@(feature_tree = true)
fn post(height) { return height }
answer = post(height = 10mm)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const height = await getKclCommandValue(
      '20mm',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: height },
      })
    ).toBeUndefined()
    expect(world.kclManager.code).toBe(source)
  })

  it('allows a call edit alongside tagged cap refactor metadata', async () => {
    const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  circle1 = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
profile = region(segments = [base.circle1])
body = extrude(profile, length = 10mm, tagEnd = $lid)
capExtrusion = extrude(body.faces.lid, length = 2mm, method = NEW)
@(feature_tree = true)
fn post(height) { return height }
answer = post(height = 4mm)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const height = await getKclCommandValue(
      '5mm',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: height },
      })
    ).toBeUndefined()
  })

  it('explains why mock validation cannot reach a geometry-dependent call', async () => {
    const { world } = await loadFunctionCall(`@settings(kclVersion = 3.0)
@(feature_tree = true)
fn post(height) { return height }
answer = post(height = 10mm)`)
    const source = `@settings(kclVersion = 3.0)
base = sketch(on = YZ) {
  circle1 = circle(center = [0mm, 0mm], start = [5mm, 0mm])
}
profile = region(segments = [base.circle1])
body = extrude(profile, length = 10mm)
p = planeOf(body, face = END)
@(feature_tree = true)
fn post(height) { return height }
answer = if p.origin[2] > 0mm { post(height = 10mm) } else { 42mm }`
    const call = 'post(height = 10mm)'
    expect(
      await world.rustContext.validateProgram(
        assertParse(source, world.instance),
        {
          start: source.indexOf(call),
          editedArgumentRanges: [],
          labels: ['height'],
          implicitInput: false,
          editable: ['height'],
        }
      )
    ).toMatchObject({
      message: expect.stringContaining('geometry measurements are estimated'),
    })
  })

  it('uses the real zero-body self-subtraction count when checking an argument', async () => {
    const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  circle1 = circle(center = [0mm, 0mm], start = [5mm, 0mm])
}
profile = region(segments = [base.circle1])
target = extrude(profile, length = 10mm)
result = subtract(target, tools = [target])
heights = [20mm]
@(feature_tree = true)
fn post(height) { return height }
answer = post(height = 10mm)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const review = async (input: string) =>
      edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: {
          argument0: await getKclCommandValue(
            input,
            world.instance,
            world.rustContext
          ),
        },
      })
    expect(await review('heights[count(result)]')).toBeUndefined()
    expect(await review('heights[1 - count(result)]')).toBeInstanceOf(Error)
    expect(world.kclManager.code).toBe(source)
  })

  it('rejects a zero-instance circular sketch pattern before changing a call', async () => {
    const source = `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn makeCopies(instances) {
  base = sketch(on = XY) {
    circle1 = circle(center = [0mm, 0mm], start = [5mm, 0mm])
  }
  return patternCircular2d(base, instances = instances, center = [20mm, 0mm])
}
copies = makeCopies(instances = 3)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const zero = await getKclCommandValue(
      '0',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: zero },
      })
    ).toMatchObject({
      message: expect.stringContaining(
        'Instances must be a positive whole number'
      ),
    })
    expect(world.kclManager.code).toBe(source)
  })

  it.each([
    { instances: 3, axisZ: '0', rejects: true },
    { instances: 3, axisZ: '2', rejects: false },
    { instances: 1, axisZ: '0', rejects: false },
  ])(
    'handles a 3D circular pattern axis $axisZ with $instances instances',
    async ({ instances, axisZ, rejects }) => {
      const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  c = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
profile = region(segments = [base.c])
body = extrude(profile, length = 10mm)
@(feature_tree = true)
fn makeCopies(axisZ) {
  return patternCircular3d(body, instances = ${instances}, axis = [0, 0, axisZ])
}
copies = makeCopies(axisZ = 1)`
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const axis = await getKclCommandValue(
        axisZ,
        world.instance,
        world.rustContext
      )
      const validation = await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: axis },
      })
      if (rejects) {
        expect(validation).toMatchObject({
          message: expect.stringContaining(
            'Circular pattern axis cannot be zero'
          ),
        })
      } else {
        expect(validation).toBeUndefined()
      }
      expect(world.kclManager.code).toBe(source)
    }
  )

  it('does not trust a circular sketch count when checking a call argument', async () => {
    const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  circle1 = circle(center = [0mm, 0mm], start = [5mm, 0mm])
}
profile = region(segments = [base.circle1])
copies = patternCircular2d(profile, instances = 13, center = [20mm, 0mm])
heights = [10mm, 20mm]
@(feature_tree = true)
fn post(height) { return height }
answer = post(height = 10mm)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const value = await getKclCommandValue(
      'heights[count(copies)]',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: value },
      })
    ).toMatchObject({
      message: expect.stringContaining('geometry measurements are estimated'),
    })
    const engineValidValue = await getKclCommandValue(
      'heights[13 - count(copies)]',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: engineValidValue },
      })
    ).toMatchObject({
      message: expect.stringContaining('geometry measurements are estimated'),
    })
    expect(world.kclManager.code).toBe(source)
  })

  it('counts copies of every solid in a circular pattern when checking an argument', async () => {
    const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  circle1 = circle(center = [0mm, 0mm], start = [5mm, 0mm])
}
profile = region(segments = [base.circle1])
first = extrude(profile, length = 10mm)
profile2 = region(segments = [base.circle1])
second = extrude(profile2, length = 20mm)
copies = patternCircular3d([first, second], axis = Z, instances = 3)
heights = [1mm, 2mm, 3mm, 4mm, 5mm]
@(feature_tree = true)
fn post(height) { return height }
answer = post(height = 1mm)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const height = await getKclCommandValue(
      'heights[count(copies)]',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: height },
      })
    ).toMatchObject({
      message: expect.stringContaining(
        "The array doesn't have any item at index 6"
      ),
    })
    expect(world.kclManager.code).toBe(source)
  })

  it('does not trust a pattern count when the callback skips a copy', async () => {
    const source = `@settings(kclVersion = 3.0)
fn transform(@i) { return { replicate = i != 1 } }
base = sketch(on = XY) {
  circle1 = circle(center = [0mm, 0mm], start = [5mm, 0mm])
}
profile = region(segments = [base.circle1])
body = extrude(profile, length = 10mm)
copies = patternTransform(body, instances = 3, transform = transform)
heights = [20mm]
@(feature_tree = true)
fn post(height) { return height }
answer = post(height = 10mm)`
    const { world } = await loadFunctionCall(source)
    const operation = getAllOperations(
      world.kclManager.lastSuccessfulOperations
    ).find((op) => isFunctionCallOperation(op) && op.group.name === 'post')
    if (!operation || !isFunctionCallOperation(operation))
      throw new Error('Expected the post call')
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const height = await getKclCommandValue(
      'heights[3 - count(copies)]',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: height },
      })
    ).toMatchObject({
      message: expect.stringContaining('geometry measurements are estimated'),
    })
    expect(world.kclManager.code).toBe(source)
  })

  it('does not validate a pattern callback with an infinite transform', async () => {
    const source = `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn arrange(divisor) {
  fn move(@i) { return { translate = [i * 10mm / divisor, 0mm, 0mm] } }
  base = sketch(on = XY) {
    circle1 = circle(center = [0mm, 0mm], start = [5mm, 0mm])
  }
  profile = region(segments = [base.circle1])
  body = extrude(profile, length = 10mm)
  return patternTransform(body, instances = 2, transform = move)
}
copies = arrange(divisor = 1)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const zero = await getKclCommandValue(
      '0',
      world.instance,
      world.rustContext
    )
    const two = await getKclCommandValue('2', world.instance, world.rustContext)
    const context = world.commandBarActor.getSnapshot().context
    const undoDepth = world.kclManager.undoDepth.value
    expect(
      await edit.command.reviewValidation?.({
        ...context,
        argumentsToSubmit: { argument0: zero },
      })
    ).toMatchObject({
      message: expect.stringContaining('geometry measurements are estimated'),
    })
    expect(world.kclManager.code).toBe(source)
    expect(world.kclManager.undoDepth.value).toBe(undoDepth)
    expect(
      await edit.command.reviewValidation?.({
        ...context,
        argumentsToSubmit: { argument0: two },
      })
    ).toBeUndefined()
  })

  it.each([
    ['direct', 'atan(dy / dx)'],
    ['array map', 'map([dy / dx], f = atan)'],
  ])(
    'keeps a valid edit when unrelated %s math uses an infinite intermediate',
    async (_, calculation) => {
      const source = `@settings(kclVersion = 3.0)
dx = 0mm
dy = 10mm
angle = ${calculation}
@(feature_tree = true)
fn post(height) { return height }
result = post(height = 10mm)`
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const height = await getKclCommandValue(
        '20mm',
        world.instance,
        world.rustContext
      )
      expect(
        await edit.command.reviewValidation?.({
          ...world.commandBarActor.getSnapshot().context,
          argumentsToSubmit: { argument0: height },
        })
      ).toBeUndefined()
      expect(world.kclManager.code).toBe(source)
    }
  )

  it('rejects a draft that indexes a missing patterned body', async () => {
    const source = `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn makeSolid(instances) {
  base = sketch(on = XY) {
    circle1 = circle(center = [0mm, 0mm], start = [5mm, 0mm])
  }
  profile = region(segments = [base.circle1])
  body = extrude(profile, length = 10mm)
  copies = patternLinear3d(body, instances = instances, distance = 15mm, axis = X)
  return copies[2]
}
answer = makeSolid(instances = 3)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const two = await getKclCommandValue('2', world.instance, world.rustContext)
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: two },
      })
    ).toMatchObject({
      message: expect.stringContaining('geometry measurements are estimated'),
    })
    expect(world.kclManager.code).toBe(source)
  })

  it('rejects a missing helix length during draft validation', async () => {
    const source = `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn makeCoil(sized) {
  return if sized {
    helix(revolutions = 5, angleStart = 0, radius = 3mm, length = 10mm, axis = Z)
  } else {
    helix(revolutions = 5, angleStart = 0, radius = 3mm, axis = Z)
  }
}
coil = makeCoil(sized = true)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const sized = await getKclCommandValue(
      'false',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: sized },
      })
    ).toMatchObject({
      message: expect.stringContaining(
        'Length is required when creating a helix around an axis.'
      ),
    })
    expect(world.kclManager.code).toBe(source)
  })

  it.each(['10mm / 0', '0mm / 0'])(
    'rejects a non-finite call argument from %s before committing',
    async (expression) => {
      const source = `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn makeCoil(height) {
  return helix(revolutions = 5, angleStart = 0, radius = 3mm, length = height, axis = Z)
}
coil = makeCoil(height = 10mm)`
      const { world, operation } = await loadFunctionCall(source)
      const edit = await prepareToEditFunctionCall({
        operation,
        kclManager: world.kclManager,
      })
      if (isErr(edit)) throw edit
      const height = await getKclCommandValue(
        '10mm',
        world.instance,
        world.rustContext
      )
      const values = { argument0: { ...height, valueText: expression } }
      expect(
        await edit.command.reviewValidation?.({
          ...world.commandBarActor.getSnapshot().context,
          argumentsToSubmit: values,
        })
      ).toMatchObject({
        message: 'Enter a finite number for height.',
      })
    }
  )

  it('rejects a finite edit that produces an infinite modeling dimension', async () => {
    const source = `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn makeCoil(value) {
  length = 10mm / value
  return helix(revolutions = 5, angleStart = 0deg, radius = 3mm, length = length, axis = Z)
}
coil = makeCoil(value = 1)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const zero = await getKclCommandValue(
      '0',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: zero },
      })
    ).toMatchObject({
      message: expect.stringContaining('non-finite number'),
    })
    expect(world.kclManager.code).toBe(source)
  })

  it('rejects an infinite radius inside a hidden modeling call', async () => {
    const source = `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn makeRing(divisor) {
  profile = circle(XY, center = [0mm, 0mm], radius = 10mm / divisor)
  return extrude(profile, length = 5mm)
}
ring = makeRing(divisor = 1)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const zero = await getKclCommandValue(
      '0',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: zero },
      })
    ).toMatchObject({
      message: expect.stringContaining('geometry measurements are estimated'),
    })
    expect(world.kclManager.code).toBe(source)
  })

  it('does not trust a region endpoint guessed from another circle', async () => {
    const source = `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  circle1 = circle(center = [0mm, 0mm], start = [5mm, 0mm])
  circle2 = circle(center = [30mm, 0mm], start = [35mm, 0mm])
}
profile = region(segments = [base.circle1])
@(feature_tree = true)
fn post(height) { return height * 2 }
answer = post(height = 10mm)`
    const { world, operation } = await loadFunctionCall(source)
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: world.kclManager,
    })
    if (isErr(edit)) throw edit
    const height = await getKclCommandValue(
      'if lastSegX(profile) < 20mm { [1, 2] } else { 22mm }',
      world.instance,
      world.rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: height },
      })
    ).toMatchObject({
      message: expect.stringContaining('geometry measurements are estimated'),
    })
    expect(world.kclManager.code).toBe(source)
  })

  it('rejects duplicate shorthand in a newly entered nested call', async () => {
    const { world, operation } =
      await loadFunctionCall(`@settings(kclVersion = 3.0)
@(feature_tree = false)
fn other(width) { return width }
width = 2
@(feature_tree = true)
fn post(height) { return height * 2 }
a = post(height = 10)`)
    const { kclManager, instance, rustContext } = world
    const edit = await prepareToEditFunctionCall({ operation, kclManager })
    if (isErr(edit)) throw edit
    const height = await getKclCommandValue(
      'other(width, width)',
      instance,
      rustContext
    )
    expect(
      await edit.command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: { argument0: height },
      })
    ).toMatchObject({ message: expect.stringContaining('supplied twice') })
  })

  it('can reopen and edit a scalar pipe substitution', async () => {
    const { world, operation } =
      await loadFunctionCall(`@settings(kclVersion = 3.0)
@(feature_tree = true)
fn increment(@x) { return x + 1 }
answer = 5 |> increment(%)`)
    const { kclManager, rustContext } = world
    const edit = await prepareToEditFunctionCall({ operation, kclManager })
    if (isErr(edit)) throw edit
    expect(edit.argDefaultValues).toEqual({ argument0: '%' })
    const submitted = await resolveArguments(
      { selectedCommand: edit.command, argumentsToSubmit: {} },
      edit.argDefaultValues,
      rustContext,
      kclManager.ast
    )
    expect(submitted).toMatchObject({ argument0: { valueText: '%' } })
  })

  it('opens an array bound call and blocks stale or interrupted edits', async () => {
    const code = `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn floorCount(@n) {
  count = n + 1
  return count
}
levels = [0..<floorCount((8 + 2) / 2)]
`
    const { world, operation, source, path, setMode } =
      await loadFunctionCall(code)
    const { kclManager, rustContext, instance } = world
    const update = vi
      .spyOn(kclManager, 'updateCodeEditor')
      .mockImplementation(() => {})
    source.mockReturnValue(`${code}\nnewValue = 1`)
    expect(
      await prepareToEditFunctionCall({ operation, kclManager })
    ).toBeInstanceOf(Error)
    source.mockReturnValue(code)
    const edit = await prepareToEditFunctionCall({ operation, kclManager })
    if (isErr(edit)) throw edit
    expect(Object.values(edit.argDefaultValues)).toEqual(['(8 + 2) / 2'])
    const { command } = edit
    const key = Object.keys(command.args ?? {})[0]
    const values = {
      [key]: await getKclCommandValue('10', instance, rustContext),
    }
    const review = () =>
      command.reviewValidation?.({
        ...world.commandBarActor.getSnapshot().context,
        argumentsToSubmit: values,
      })
    expect(await review()).toBeUndefined()
    values[key] = await getKclCommandValue('20', instance, rustContext)
    expect(await runCommand(command, values)).toBeInstanceOf(Error)
    expect(update).not.toHaveBeenCalled()
    values[key] = await getKclCommandValue('10', instance, rustContext)
    for (const mode of ['animating to sketch solve mode', 'sketchSolveMode']) {
      setMode(mode)
      expect(
        await prepareToEditFunctionCall({ operation, kclManager })
      ).toBeInstanceOf(Error)
      expect(await runCommand(command, values)).toBeInstanceOf(Error)
      expect(update).not.toHaveBeenCalled()
    }
    setMode('idle')
    const wait = vi.spyOn(rustContext, 'waitForAllEngineModelingCommands')
    wait.mockRejectedValueOnce(new DOMException('Interrupted', 'AbortError'))
    expect(await review()).toBeInstanceOf(Error)
    wait.mockRejectedValueOnce(new Error('Engine disconnected'))
    expect(await review()).toBeInstanceOf(Error)
    wait.mockRestore()
    expect(await runCommand(command, values)).toBeInstanceOf(Error)
    expect(update).not.toHaveBeenCalled()
    const pending = Promise.withResolvers<undefined>()
    const validate = vi
      .spyOn(rustContext, 'validateProgram')
      .mockReturnValue(pending.promise)
    const validation = review()
    expect(validate).toHaveBeenCalledOnce()
    kclManager.path = 'another-file.kcl'
    pending.resolve(undefined)
    const stale = new Error(
      'The code changed. Close this dialog and reopen the function to edit it.'
    )
    expect(await validation).toEqual(stale)
    expect(await runCommand(command, values)).toEqual(stale)
    kclManager.path = path
    source.mockReturnValue(`${code}\nnewValue = 1`)
    expect(await runCommand(command, values)).toEqual(stale)
    expect(update).not.toHaveBeenCalled()
  })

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
