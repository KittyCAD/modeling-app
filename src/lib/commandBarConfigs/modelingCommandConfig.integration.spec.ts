import { deferOperation } from '@src/lib/commands/operation'
import { geometryTools } from '@src/lib/kcl/registry/geometryTools'
import { mockExecAstAndReportErrors } from '@src/lang/modelingWorkflows'
import { createPathToNodeForLastVariable } from '@src/lang/modifyAst'
import { getNextAvailableDatumName } from '@src/lang/modifyAst/gdt'
import {
  type Artifact,
  assertParse,
  getAllOperations,
  recast,
} from '@src/lang/wasm'
import { modelingCommandCodemods } from '@src/lib/commandBarConfigs/modelingCommandCodemods'
import {
  extrudeSelectionRequiresBodyType,
  extrudeSelectionRequiresMethod,
  getDefaultGdtTolerance,
  type ModelingCommandSchema,
  modelingMachineCommandConfig,
  profileSelectionRequiresBodyType,
} from '@src/lib/commandBarConfigs/modelingCommandConfig'
import {
  modelingCommandStdLibDriftConfig,
  modelingStdLibCommandArgs,
  modelingStdLibCommandStatus,
  modelingStdLibCommandUsesExperimentalFeatures,
  type StdLibCommandDriftConfig,
  stdLibCommandArgs,
  stdLibCommandSources,
  stdLibCommandStatus,
} from '@src/lib/commandBarConfigs/modelingCommandStdLib'
import {
  STD_LIB_COMMANDS,
  STD_LIB_ENUMS,
  stdLibEnumOptions,
  type StdLibCommandArg,
} from '@src/lib/commandBarConfigs/modelingCommandStdLibCommands'
import type {
  CommandArgumentConfig,
  KclCommandValue,
} from '@src/lib/commandTypes'
import type { CommandBarContext } from '@src/machines/commandBarMachine'
import {
  KCL_AXIS_Z,
  KCL_DEFAULT_ROTATE_ANGLE,
  KCL_DEFAULT_TRANSLATE_X,
} from '@src/lib/constants'
import {
  canSubmitSelectionArg,
  type ResolvedSelectionType,
} from '@src/lib/selections'
import { stringToKclExpression } from '@src/lib/kclHelpers'
import { enginelessExecutor } from '@src/lib/testHelpers'
import { isArray } from '@src/lib/utils'
import type {
  ModelingMachineContext,
  Selections,
} from '@src/machines/modelingSharedTypes'
import { buildTheWorldAndNoEngineConnection } from '@src/unitTestUtils'
import { assert, describe, expect, it, onTestFinished, vi } from 'vitest'
import { createActor } from 'xstate'
import { commandBarMachine } from '@src/machines/commandBarMachine'
import type { MachineManager } from '@src/lib/MachineManager'
import type { Command } from '@src/lib/commandTypes'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { GLOBAL_COMMAND_SCOPES } from '@src/registry/contracts/commands'

function selectionsForArtifact(artifact?: Artifact): Selections {
  return {
    graphSelections: [
      {
        artifact,
        codeRef: { range: [0, 1, 0], pathToNode: [] },
      },
    ],
    otherSelections: [],
  }
}

function parsedLength(value = '5'): KclCommandValue {
  return {
    valueAst: {},
    valueText: value,
    valueCalculated: value,
  } as KclCommandValue
}

function bodyTypeRequiredForCommand(
  commandName: 'Extrude' | 'Sweep' | 'Loft' | 'Revolve',
  argumentsToSubmit: Record<string, unknown>
): boolean {
  const commandConfig = modelingMachineCommandConfig[commandName]
  if (!commandConfig || isArray(commandConfig)) {
    throw new Error(`${commandName} should have a single command config`)
  }

  const bodyTypeArg = commandConfig.args?.bodyType
  if (!bodyTypeArg) {
    throw new Error(`${commandName} should expose bodyType`)
  }

  return typeof bodyTypeArg.required === 'function'
    ? bodyTypeArg.required({ argumentsToSubmit })
    : bodyTypeArg.required
}

it('defaults STL exports to binary and keeps ASCII available', () => {
  const config = modelingMachineCommandConfig.Export
  const storage = config && !isArray(config) ? config.args?.storage : undefined
  if (
    storage?.inputType !== 'options' ||
    typeof storage.defaultValue !== 'function' ||
    typeof storage.options !== 'function'
  ) {
    throw new Error('Export should expose format-specific storage options')
  }

  const context: CommandBarContext = {
    commands: [],
    machineManager: {} as MachineManager,
    wasmInstancePromise: Promise.resolve({} as ModuleType),
    argumentsToSubmit: { type: 'stl' },
    argumentDrafts: {},
  }
  expect(storage.defaultValue(context)).toBe('binary')
  expect(storage.options(context)).toMatchObject([
    { value: 'binary', isCurrent: true },
    { value: 'ascii', isCurrent: false },
  ])
})

describe('STEP schema export options', () => {
  function schemaArgument() {
    const config = modelingMachineCommandConfig.Export
    if (
      !config ||
      isArray(config) ||
      config.args?.schema?.inputType !== 'options'
    ) {
      throw new Error('Export should expose schema options')
    }
    return config.args.schema
  }

  it('defaults to AP242 and offers all three STEP schemas', () => {
    const schema = schemaArgument()
    const options =
      typeof schema.options === 'function'
        ? schema.options({ argumentsToSubmit: { type: 'step' } })
        : schema.options

    expect(schema.defaultValue).toBe('ap242')
    expect(options.map((option) => option.value)).toEqual([
      'ap203',
      'ap214',
      'ap242',
    ])
    expect(options.find((option) => option.isCurrent)?.value).toBe('ap242')
  })

  it.each(['step', 'gltf', 'obj', 'stl', 'ply', 'fbx', undefined])(
    'shows the schema selector only when the format is STEP (%s)',
    (type) => {
      const schema = schemaArgument()
      if (typeof schema.hidden !== 'function') {
        throw new Error('Export schema visibility should depend on the format')
      }
      expect(
        schema.hidden({ argumentsToSubmit: { type, schema: 'ap214' } })
      ).toBe(type !== 'step')
    }
  )
})

describe('GDT Datum Default Name', () => {
  it('should work with command bar when datum A already exists', async () => {
    // Test command bar integration with existing datum
    const codeWithDatum = `sketch001 = startSketchOn(XY)
profile001 = startProfile(sketch001, at = [0, 0])
  |> line(end = [10, 0])
  |> close()
extrude001 = extrude(profile001, length = 10, tagEnd = $capEnd001)
gdt::datum(face = capEnd001, name = "A")`

    const { instance } = await buildTheWorldAndNoEngineConnection()
    const ast = assertParse(codeWithDatum, instance)

    // Should return 'B' since 'A' is already used
    expect(getNextAvailableDatumName(ast)).toBe('B')
  })

  it('skips a datum name supplied by a variable', async () => {
    const world = await buildTheWorldAndNoEngineConnection()
    onTestFinished(() => {
      world.commandBarActor.stop()
      world.settingsActor.stop()
    })
    const ast = assertParse(
      `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  rim = circle(center = [0mm, 0mm], start = [15mm, 0mm])
}
part = extrude(region(segments = [profile.rim]), length = 10mm, tagEnd = $cap)
label = "A"
gdt::datum(face = cap, name = label)`,
      world.instance
    )
    const { operations } = await enginelessExecutor(ast, world.rustContext)
    const context = {
      kclManager: { ast, operations: getAllOperations(operations) },
    } as ModelingMachineContext
    const config = modelingMachineCommandConfig['GDT Datum']
    assert(config && !isArray(config))
    const name = config.args?.name
    assert(name?.inputType === 'string')
    assert(typeof name.defaultValue === 'function')
    expect(
      name.defaultValue(world.commandBarActor.getSnapshot().context, context)
    ).toBe('B')
  })
})

describe('GDT text input validation', () => {
  it.each([
    ['GDT Note', 'note'],
    ['GDT Annotation', 'annotation'],
    ['GDT Datum', 'name'],
  ] as const)(
    'rejects unsupported quotes in %s',
    async (commandName, argName) => {
      const config = modelingMachineCommandConfig[commandName]
      if (!config || isArray(config))
        throw new Error('Expected a command config')
      const arg = Object.entries(config.args ?? {}).find(
        ([name]) => name === argName
      )?.[1]
      if (!arg || !('validation' in arg) || !arg.validation) {
        throw new Error('Expected GDT text validation')
      }
      expect(
        await arg.validation({
          data: { [argName]: 'Use "datum A"' },
          context: {} as CommandBarContext,
        })
      ).toEqual(expect.any(String))
      expect(
        await arg.validation({
          data: 'Use "datum A"',
          context: {} as CommandBarContext,
        })
      ).toEqual(expect.any(String))
      for (const data of ['Use datum A', { [argName]: 'Use datum A' }]) {
        expect(
          await arg.validation({ data, context: {} as CommandBarContext })
        ).toBe(true)
      }
    }
  )
})

describe('GDT dialog text validation', () => {
  it.each([
    ['GDT Note', 'note'],
    ['GDT Annotation', 'annotation'],
    ['GDT Datum', 'name'],
  ] as const)(
    'keeps invalid %s text editable and submits the corrected draft',
    async (commandName, argName) => {
      const config = modelingMachineCommandConfig[commandName]
      if (!config || isArray(config)) throw new Error('Expected GDT config')
      const arg = Object.entries(config.args ?? {}).find(
        ([name]) => name === argName
      )?.[1]
      if (!arg || (arg.inputType !== 'text' && arg.inputType !== 'string'))
        throw new Error('Expected GDT text argument')
      const onSubmit = vi.fn()
      const command = {
        name: commandName,
        groupId: 'modeling',
        scopes: GLOBAL_COMMAND_SCOPES,
        useModelingDialog: true,
        needsReview: false,
        operation: deferOperation(onSubmit),
        args: {
          [argName]: {
            inputType: arg.inputType,
            validation: arg.validation,
            required: true,
            hidden: false,
          },
          framePlane: { inputType: 'string', required: false },
        },
      } satisfies Command
      const actor = createActor(commandBarMachine, {
        input: {
          commands: [command],
          wasmInstancePromise: Promise.resolve({} as ModuleType),
          machineManager: {} as MachineManager,
        },
      }).start()
      try {
        // Existing text must be checked even when editing only another field.
        actor.send({
          type: 'Find and select command',
          data: {
            name: command.name,
            groupId: command.groupId,
            argDefaultValues: {
              [argName]: 'Use "datum A"',
              nodeToEdit: [1, 2],
            },
          },
        })
        for (const text of [
          'Use "datum A"',
          'C:\\parts',
          'line\nbreak',
          'tab\there',
        ]) {
          actor.send({
            type: 'Submit command from dialog',
            data: { argumentsToSubmit: { [argName]: text, framePlane: 'XZ' } },
          })
          await vi.waitFor(() => {
            expect(actor.getSnapshot().matches('Gathering arguments')).toBe(
              true
            )
            expect(actor.getSnapshot().context.reviewValidationError).toEqual(
              expect.any(String)
            )
          })
          expect(actor.getSnapshot().context.argumentsToSubmit[argName]).toBe(
            text
          )
          expect(onSubmit).not.toHaveBeenCalled()
          actor.send({ type: 'Dialog draft changed' })
        }
        actor.send({
          type: 'Submit command from dialog',
          data: {
            argumentsToSubmit: {
              [argName]: "Use the part's datum",
              framePlane: 'XZ',
            },
          },
        })
        await vi.waitFor(() =>
          expect(onSubmit).toHaveBeenCalledExactlyOnceWith({
            [argName]: "Use the part's datum",
            framePlane: 'XZ',
            nodeToEdit: [1, 2],
          })
        )
      } finally {
        actor.stop()
      }
    }
  )
})

it('distinguishes named GD&T datum lists from typed shorthand', async () => {
  const config = modelingMachineCommandConfig['GDT Parallelism']
  if (!config || isArray(config)) throw new Error('Expected GDT config')
  const datums = config.args?.datums
  if (
    datums?.inputType !== 'kcl' ||
    !datums.kclValueToInput ||
    !datums.inputToKclValue
  ) {
    throw new Error('Expected GD&T datum converters')
  }

  const { instance } = await buildTheWorldAndNoEngineConnection()
  for (const name of ['D', 'REFS']) {
    const input = datums.kclValueToInput(name)
    const value = datums.inputToKclValue(input)
    const ast = assertParse(`datums = ${value}`, instance)
    expect(recast(ast, instance)).toBe(`datums = ${name}\n`)
  }
  expect(datums.kclValueToInput('["D"]')).toBe('D')
  expect(datums.inputToKclValue('D')).toBe('["D"]')
  expect(datums.inputToKclValue('A, B')).toBe('["A", "B"]')
})

describe('GDT tolerance defaults', () => {
  it('uses the current file unit for the tolerance input default', () => {
    const modelingContext = {
      kclManager: {
        fileSettings: {
          defaultLengthUnit: 'in',
        },
      },
    } as unknown as ModelingMachineContext

    expect(getDefaultGdtTolerance({}, modelingContext)).toBe('0.1in')
    expect(getDefaultGdtTolerance({})).toBe('0.1mm')
  })

  it('wires the unit-aware default into tolerance-bearing GD&T commands', () => {
    const commandNames = [
      'GDT Flatness',
      'GDT Position',
      'GDT Profile',
      'GDT Distance',
      'GDT Perpendicularity',
      'GDT Angularity',
      'GDT Concentricity',
      'GDT Symmetry',
      'GDT Runout',
      'GDT Parallelism',
    ] as const

    for (const commandName of commandNames) {
      const commandConfig = modelingMachineCommandConfig[commandName]
      if (!commandConfig || isArray(commandConfig)) {
        throw new Error(`${commandName} should have a single command config`)
      }

      expect(commandConfig.args?.tolerance).toMatchObject({
        inputType: 'kcl',
        defaultValue:
          commandName === 'GDT Distance' ? undefined : getDefaultGdtTolerance,
      })
      expect(
        commandConfig.args?.tolerance?.valueSummary?.({
          valueCalculated: '2.54mm',
          valueText: '0.1in',
        } as KclCommandValue)
      ).toBe('0.1in')
    }
  })

  it('allows Distance tolerance to be omitted or cleared', () => {
    const config = modelingMachineCommandConfig['GDT Distance']
    if (!config || isArray(config)) {
      throw new Error('GDT Distance should have a single command config')
    }
    expect(config.args?.tolerance).toMatchObject({
      inputType: 'kcl',
      required: false,
      defaultValue: undefined,
    })
  })

  it('requires datums for datum-axis GD&T commands', () => {
    for (const commandName of [
      'GDT Concentricity',
      'GDT Symmetry',
      'GDT Runout',
    ] as const) {
      const commandConfig = modelingMachineCommandConfig[commandName]
      if (!commandConfig || isArray(commandConfig)) {
        throw new Error(`${commandName} should have a single command config`)
      }

      expect(commandConfig.args?.datums).toMatchObject({
        inputType: 'kcl',
        required: true,
      })
    }
  })
})

it.each([
  ['[primary, "B"]'],
  ['["B", primary]'],
  ['["A", /* backup */ "B"]'],
  ['["a"]'],
  ['["AB"]'],
  ['[primary + "", "B"]'],
  ['["A", "B"]', 'A, B'],
  [`[ 'A', "B", ]`, 'A, B', '["A", "B"]'],
])(
  'round-trips GD&T datum references in %s',
  (kcl, input = kcl, output = kcl) => {
    const config = modelingMachineCommandConfig['GDT Parallelism']
    if (!config || isArray(config)) throw new Error('Expected GDT config')
    const datums = config.args?.datums
    if (
      datums?.inputType !== 'kcl' ||
      !datums.kclValueToInput ||
      !datums.inputToKclValue
    ) {
      throw new Error('Expected GD&T datum converters')
    }
    const displayed = datums.kclValueToInput(kcl)
    expect(displayed).toBe(input)
    expect(datums.inputToKclValue(displayed)).toBe(output)
  }
)

describe('Pattern instance summaries', () => {
  it('shows the exact count used for validation', () => {
    for (const name of ['Pattern Linear 3D', 'Pattern Circular 3D'] as const) {
      const config = modelingMachineCommandConfig[name]
      if (!config || isArray(config)) throw new Error(name)
      const summary = (valueText: string, valueCalculated: string) =>
        config.args?.instances?.valueSummary?.({
          valueText,
          valueCalculated,
        } as KclCommandValue)
      expect(summary('3.00001', '3.00001')).toBe('3.00001')
      expect(summary('0.3 / 0.1', '2.9999999999999996')).toBe(
        '2.9999999999999996'
      )
      expect(summary('3 / 1', '3')).toBe('3')
      expect(summary('6mm / 2mm', '3_')).toBe('3_')
      expect(summary('unknown', 'NAN')).toBe("Can't calculate")
    }
  })
})

describe('Extrude surface arguments', () => {
  it('allows extrude profiles to include body edge selections', () => {
    const commandConfig = modelingMachineCommandConfig.Extrude
    if (!commandConfig || isArray(commandConfig)) {
      throw new Error('Extrude should have a single command config')
    }

    expect(commandConfig.args?.sketches).toMatchObject({
      inputType: 'selection',
      selectionTypes: expect.arrayContaining([
        'segment',
        'sweepEdge',
        'primitiveEdge',
        'enginePrimitiveEdge',
      ]),
    })
  })

  it('requires bodyType when extruding sketch segments after length is confirmed', () => {
    expect(
      bodyTypeRequiredForCommand('Extrude', {
        sketches: selectionsForArtifact({ type: 'segment' } as Artifact),
        length: parsedLength(),
      })
    ).toBe(true)
  })

  it('requires bodyType when extruding sweep edges after length is confirmed', () => {
    expect(
      bodyTypeRequiredForCommand('Extrude', {
        sketches: selectionsForArtifact({ type: 'sweepEdge' } as Artifact),
        length: parsedLength(),
      })
    ).toBe(true)
  })

  it('requires bodyType when extruding engine edge selections after length is confirmed', () => {
    expect(
      bodyTypeRequiredForCommand('Extrude', {
        sketches: {
          graphSelections: [],
          otherSelections: [
            {
              type: 'enginePrimitive',
              entityId: 'edge-entity',
              parentEntityId: 'body-entity',
              primitiveIndex: 0,
              primitiveType: 'edge',
            },
          ],
        },
        length: parsedLength(),
      })
    ).toBe(true)
  })

  it('requires method when extruding body edges after length is confirmed', () => {
    expect(
      extrudeSelectionRequiresMethod({
        argumentsToSubmit: {
          sketches: selectionsForArtifact({ type: 'sweepEdge' } as Artifact),
          length: parsedLength(),
        },
      })
    ).toBe(true)

    expect(
      extrudeSelectionRequiresMethod({
        argumentsToSubmit: {
          sketches: selectionsForArtifact({
            type: 'primitiveEdge',
          } as Artifact),
          length: parsedLength(),
        },
      })
    ).toBe(true)

    expect(
      extrudeSelectionRequiresMethod({
        argumentsToSubmit: {
          sketches: {
            graphSelections: [
              {
                entityRef: {
                  type: 'edge',
                  side_faces: ['face-1', 'face-2'],
                },
                codeRef: { range: [0, 1, 0], pathToNode: [] },
              },
            ],
            otherSelections: [],
          },
          length: parsedLength(),
        },
      })
    ).toBe(true)

    expect(
      extrudeSelectionRequiresMethod({
        argumentsToSubmit: {
          sketches: {
            graphSelections: [],
            otherSelections: [
              {
                type: 'enginePrimitive',
                entityId: 'edge-entity',
                parentEntityId: 'body-entity',
                primitiveIndex: 0,
                primitiveType: 'edge',
              },
            ],
          },
          length: parsedLength(),
        },
      })
    ).toBe(true)
  })

  it('keeps method optional for sketch segments and before length is confirmed', () => {
    expect(
      extrudeSelectionRequiresMethod({
        argumentsToSubmit: {
          sketches: selectionsForArtifact({ type: 'segment' } as Artifact),
          length: parsedLength(),
        },
      })
    ).toBe(false)

    expect(
      extrudeSelectionRequiresMethod({
        argumentsToSubmit: {
          sketches: selectionsForArtifact({ type: 'sweepEdge' } as Artifact),
          length: '5',
        },
      })
    ).toBe(false)
  })

  it('keeps bodyType optional for sketch segments before length is confirmed', () => {
    expect(
      extrudeSelectionRequiresBodyType({
        argumentsToSubmit: {
          sketches: selectionsForArtifact({ type: 'segment' } as Artifact),
          length: '5',
        },
      })
    ).toBe(false)
  })

  it('keeps bodyType optional for closed extrude profiles and regions', () => {
    expect(
      extrudeSelectionRequiresBodyType({
        argumentsToSubmit: {
          sketches: selectionsForArtifact({ type: 'solid2d' } as Artifact),
          length: parsedLength(),
        },
      })
    ).toBe(false)

    expect(
      extrudeSelectionRequiresBodyType({
        argumentsToSubmit: {
          sketches: selectionsForArtifact({
            type: 'path',
            subType: 'region',
          } as Artifact),
          length: parsedLength(),
        },
      })
    ).toBe(false)
  })

  it('keeps bodyType optional for a Face API region without a legacy artifact', () => {
    expect(
      extrudeSelectionRequiresBodyType({
        argumentsToSubmit: {
          sketches: {
            graphSelections: [
              {
                entityRef: { type: 'solid2d', solid2d_id: 'region-entity' },
                codeRef: { range: [0, 1, 0], pathToNode: [] },
              },
            ],
            otherSelections: [],
          },
          length: parsedLength(),
        },
      })
    ).toBe(false)
  })

  it('requires bodyType for a Face API edge without a legacy artifact', () => {
    expect(
      extrudeSelectionRequiresBodyType({
        argumentsToSubmit: {
          sketches: {
            graphSelections: [
              {
                entityRef: {
                  type: 'edge',
                  side_faces: ['face-1', 'face-2'],
                },
                codeRef: { range: [0, 1, 0], pathToNode: [] },
              },
            ],
            otherSelections: [],
          },
          length: parsedLength(),
        },
      })
    ).toBe(true)
  })

  it('requires bodyType for valid segment selections before artifact data is available', () => {
    expect(
      extrudeSelectionRequiresBodyType({
        argumentsToSubmit: {
          sketches: selectionsForArtifact(),
          length: parsedLength(),
        },
      })
    ).toBe(true)
  })
})

describe('Helix cylinder selection', () => {
  it('accepts a region-backed cylinder', () => {
    const commandConfig = modelingMachineCommandConfig.Helix
    if (!commandConfig || isArray(commandConfig)) {
      throw new Error('Helix should have a single command config')
    }

    const cylinderArg = commandConfig.args?.cylinder
    if (!cylinderArg || cylinderArg.inputType !== 'selection') {
      throw new Error('Helix should expose a cylinder selection argument')
    }

    expect(
      canSubmitSelectionArg(
        new Map<ResolvedSelectionType, number>([['pathRegion', 1]]),
        {
          inputType: 'selection',
          selectionTypes: cylinderArg.selectionTypes,
          multiple: cylinderArg.multiple,
          required: true,
        }
      )
    ).toBe(true)
  })
})

describe('Sweep-like bodyType argument', () => {
  it('marks the legacy relativeTo argument as deprecated', () => {
    const commandConfig = modelingMachineCommandConfig.Sweep
    if (!commandConfig || isArray(commandConfig)) {
      throw new Error('Sweep should have a single command config')
    }

    expect(commandConfig.args?.relativeTo).toMatchObject({
      inputType: 'options',
      status: 'deprecated',
      statusMessage:
        "Deprecated. Use 'translateProfileToPath' and 'orientProfilePerpendicular' instead. What is the sweep relative to? Can be either 'sketchPlane' or 'trajectoryCurve'.",
    })
  })

  it('requires bodyType for sweep segment profiles after the path is selected', () => {
    expect(
      bodyTypeRequiredForCommand('Sweep', {
        sketches: selectionsForArtifact({ type: 'segment' } as Artifact),
        path: selectionsForArtifact({ type: 'path' } as Artifact),
      })
    ).toBe(true)
  })

  it('checks sweep profiles without treating the path segment as a surface profile', () => {
    expect(
      bodyTypeRequiredForCommand('Sweep', {
        sketches: selectionsForArtifact({ type: 'solid2d' } as Artifact),
        path: selectionsForArtifact({ type: 'segment' } as Artifact),
      })
    ).toBe(false)
  })

  it('requires bodyType for loft and revolve segment profiles', () => {
    for (const commandName of ['Loft', 'Revolve'] as const) {
      expect(
        bodyTypeRequiredForCommand(commandName, {
          sketches: selectionsForArtifact({ type: 'segment' } as Artifact),
        })
      ).toBe(true)
    }
  })

  it('keeps bodyType optional for closed profiles and regions', () => {
    for (const artifact of [
      { type: 'solid2d' },
      { type: 'path', subType: 'region' },
    ] as Artifact[]) {
      expect(
        profileSelectionRequiresBodyType({
          argumentsToSubmit: {
            sketches: selectionsForArtifact(artifact),
          },
        })
      ).toBe(false)
    }
  })
})

describe('Transform arguments', () => {
  it('checks the evaluated instance count in both pattern commands', async ({
    onTestFinished,
  }) => {
    const world = await buildTheWorldAndNoEngineConnection()
    onTestFinished(() => {
      world.commandBarActor.stop()
      world.settingsActor.stop()
    })
    const wasmInstance = world.instance
    const value = async (text: string) => {
      const result = await stringToKclExpression(text, world.rustContext, {
        allowArrays: true,
      })
      if (!('valueAst' in result)) throw new Error(text)
      return result
    }
    const args = {
      solids: { graphSelections: [], otherSelections: [] },
      axis: 'Z',
      center: await value('[0, 0, 0]'),
      distance: await value('12'),
    }
    for (const [name, call] of [
      [
        'Pattern Linear 3D',
        'patternLinear3d(post, instances = 3, distance = 12, axis = Z)',
      ],
      [
        'Pattern Circular 3D',
        'patternCircular3d(post, instances = 3, center = [0, 0, 0], axis = Z)',
      ],
    ] as const) {
      const ast = assertParse(
        `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  rim = circle(start = [4mm, 0mm], center = [0mm, 0mm])
}
post = extrude(region(segments = [profile.rim]), length = 12mm)
copies = ${call}`,
        wasmInstance
      )
      const nodeToEdit = createPathToNodeForLastVariable(ast, false)
      const apply = async (text: string) => {
        const result = await modelingCommandCodemods[name].run({
          ast,
          model: world.kclManager,
          wasmInstance,
          args: { ...args, nodeToEdit, instances: await value(text) },
        })
        if (result instanceof Error) throw result
        const error = await mockExecAstAndReportErrors(
          result.modifiedAst,
          world.rustContext
        )
        return error ?? result
      }
      for (const text of ['2.5', '5 / 2', '-1', '0']) {
        expect(await apply(text), `${name}: ${text}`).toEqual(
          new Error('semantic: Instances must be a positive whole number.')
        )
      }
      expect(await apply('1')).not.toBeInstanceOf(Error)
      const result = await apply('1 + 2')
      if (result instanceof Error) throw result
      expect(recast(result.modifiedAst, wasmInstance)).toContain(
        'instances = 1 + 2'
      )
    }
  })

  it('prepopulates clearable transform values', () => {
    for (const [commandName, argName, defaultValue] of [
      ['Translate', 'x', KCL_DEFAULT_TRANSLATE_X],
      ['Rotate', 'axis', KCL_AXIS_Z],
      ['Rotate', 'angle', KCL_DEFAULT_ROTATE_ANGLE],
    ] as const) {
      const commandConfig = modelingMachineCommandConfig[commandName]
      if (!commandConfig || isArray(commandConfig)) {
        throw new Error(`${commandName} should have a single command config`)
      }

      const args = commandConfig.args as Record<string, unknown> | undefined
      expect(args?.[argName]).toMatchObject({
        defaultValue,
        prepopulate: true,
      })
    }
  })

  it('accepts helices only for supported transforms', () => {
    for (const commandName of [
      'Translate',
      'Rotate',
      'Scale',
      'Clone',
    ] as const) {
      const commandConfig = modelingMachineCommandConfig[commandName]
      if (!commandConfig || isArray(commandConfig)) {
        throw new Error(`${commandName} should have a single command config`)
      }

      const objectsArg = commandConfig.args?.objects
      if (!objectsArg || !('selectionTypes' in objectsArg)) {
        throw new Error(`${commandName}.objects should be a selection argument`)
      }
      const selectionTypes = objectsArg.selectionTypes
      if (
        commandName === 'Translate' ||
        commandName === 'Scale' ||
        commandName === 'Rotate'
      ) {
        expect(selectionTypes).toContain('helix')
      } else {
        expect(selectionTypes).not.toContain('helix')
      }
    }
  })

  it('does not require or show Clone variableName while editing an existing clone', () => {
    const commandConfig = modelingMachineCommandConfig.Clone
    if (!commandConfig || isArray(commandConfig)) {
      throw new Error('Clone should have a single command config')
    }

    const variableNameArg = commandConfig.args?.variableName
    if (!variableNameArg) {
      throw new Error('Clone.variableName should exist')
    }

    const creatingContext = { argumentsToSubmit: {} }
    const editingContext = { argumentsToSubmit: { nodeToEdit: [] } }
    const required =
      typeof variableNameArg.required === 'function'
        ? variableNameArg.required
        : () => variableNameArg.required
    const hidden =
      typeof variableNameArg.hidden === 'function'
        ? variableNameArg.hidden
        : () => variableNameArg.hidden

    expect(required(creatingContext)).toBe(true)
    expect(hidden(creatingContext)).toBeFalsy()
    expect(required(editingContext)).toBe(false)
    expect(hidden(editingContext)).toBe(true)
  })
})

const uniqueSorted = (values: string[]) => [...new Set(values)].sort()

const isDeprecatedStdLibArg = (
  arg: (typeof STD_LIB_COMMANDS)[keyof typeof STD_LIB_COMMANDS]['args'][number]
) => arg.deprecated || arg.deprecatedSince !== null

function pointAndClickStdLibArgs(config: StdLibCommandDriftConfig) {
  const omitted = new Set<string>(config.omittedStdLibArgs ?? [])
  const includedDeprecated = new Set<string>(config.deprecatedStdLibArgs ?? [])

  return stdLibCommandArgsForConfig(config)
    .filter(
      (arg) => !isDeprecatedStdLibArg(arg) || includedDeprecated.has(arg.name)
    )
    .filter((arg) => !omitted.has(arg.name))
}

function stdLibCommandArgsForConfig(config: StdLibCommandDriftConfig) {
  return stdLibCommandSources(config).flatMap<StdLibCommandArg>(
    (command) => command.args
  )
}

describe('stdlib command arg derivation', () => {
  it('derives enum options while keeping UI defaults and labels', () => {
    const values = STD_LIB_ENUMS['view::Visibility']
    const options = stdLibEnumOptions(values, 'Hide', { Hide: 'Hide all' })

    expect(options.map(({ value }) => value)).toEqual(['Hide', 'Show'])
    expect(options[0]).toEqual({
      name: 'Hide all',
      value: 'Hide',
      isCurrent: true,
    })
    expect(options[1].name).toBe('Show')
  })

  it('derives nested camera arguments from their stdlib source', () => {
    const args =
      modelingStdLibCommandArgs<ModelingCommandSchema['Named View']>(
        'Named View'
      )
    const cameraArgs =
      stdLibCommandArgs<Record<string, unknown>>('view::oriented')

    expect(args.target).toEqual(cameraArgs.target)
    expect(args.target.documentation).toBeTruthy()
    expect(args).toHaveProperty('camera')
  })

  it('only derives docs for fields backed by a single stdlib argument', () => {
    const args = stdLibCommandArgs<Record<string, unknown>>('gdt::position', {
      argAliases: { faces: 'objects', edges: 'objects', tolerance: 'value' },
      overrides: { objects: { description: 'Pick the features to annotate.' } },
    })
    const docs = STD_LIB_COMMANDS['gdt::position'].args

    expect(args.objects.documentation).toBeUndefined()
    expect(args.objects.description).toBe('Pick the features to annotate.')
    expect(args.value.documentation).toBe(
      docs.find((arg) => arg.name === 'tolerance')?.docs?.trim()
    )
    expect(args.datums.documentation).toBe(
      docs.find((arg) => arg.name === 'datums')?.docs?.trim()
    )
    expect(args.value.description).toBeUndefined()
  })

  it('derives base command-bar arg config from KCL stdlib metadata', () => {
    const args = modelingStdLibCommandArgs<ModelingCommandSchema['Extrude']>(
      'Extrude',
      {
        overrides: {
          sketches: {
            inputType: 'selection',
            selectionTypes: [],
            multiple: true,
          },
        },
      }
    )

    expect(args.sketches).toMatchObject({
      inputType: 'selection',
      required: true,
    })
    expect(args.length).toMatchObject({ inputType: 'kcl', required: false })
    expect(args.symmetric).toMatchObject({
      inputType: 'boolean',
      required: false,
    })
    expect(args.tagStart).toMatchObject({
      inputType: 'tagDeclarator',
      required: false,
    })
    expect(args.draftAngle).toMatchObject({
      inputType: 'kcl',
      required: false,
      status: 'experimental',
    })
    expect(args.twistCenter).toMatchObject({
      inputType: 'vector2d',
      required: false,
    })
    expect(args.direction).toMatchObject({
      required: false,
    })
    expect(args.direction.status).toBeUndefined()
  })

  it('derives command status from KCL stdlib metadata', () => {
    expect(modelingStdLibCommandStatus('Helical Gear')).toBe('experimental')
    expect(modelingStdLibCommandStatus('Delete')).toBeUndefined()
    expect(modelingStdLibCommandStatus('Extrude')).toBeUndefined()
    expect(stdLibCommandStatus('startSketchOn')).toBe('deprecated')
  })

  it('derives experimental settings from KCL stdlib metadata', () => {
    const cases: [
      Parameters<typeof modelingStdLibCommandUsesExperimentalFeatures>[0],
      Record<string, unknown>,
      boolean,
    ][] = [
      ['Extrude', {}, false],
      ['Extrude', { draftAngle: parsedLength('45deg') }, true],
      ['Extrude', { sketches: selectionsForArtifact() }, false],
      ['Extrude', { direction: selectionsForArtifact() }, false],
      ['Revolve', { axis: selectionsForArtifact() }, false],
      ['Helix', { axis: selectionsForArtifact() }, false],
      ['Fillet', { edges: selectionsForArtifact() }, false],
      ['Fillet', { version: parsedLength('2') }, true],
      ['Chamfer', { edges: selectionsForArtifact() }, false],
      ['Chamfer', { version: parsedLength('2') }, true],
      ['Mirror 3D', { across: selectionsForArtifact() }, false],
      ['Helical Gear', {}, true],
    ]

    for (const [commandName, args, usesExperimentalFeatures] of cases) {
      expect(
        modelingStdLibCommandUsesExperimentalFeatures(commandName, args),
        commandName
      ).toBe(usesExperimentalFeatures)
    }
  })

  it('keeps non-experimental stdlib args non-experimental in the command bar', () => {
    const sweepCommand = modelingMachineCommandConfig.Sweep
    if (!sweepCommand || isArray(sweepCommand)) {
      throw new Error('Sweep should have a single command config')
    }

    expect(sweepCommand.args?.version?.status).toBeUndefined()
    expect(
      modelingStdLibCommandUsesExperimentalFeatures('Sweep', {
        version: parsedLength('2'),
      })
    ).toBe(false)
  })
})

describe('modeling command stdlib drift', () => {
  it('gives every shared edit one Area tool and a distinct refactoring', () => {
    expect(geometryTools.map(({ name }) => name).sort()).toEqual(
      Object.keys(modelingCommandCodemods).sort()
    )
    expect(new Set(geometryTools.map(({ tool }) => tool.id)).size).toBe(
      geometryTools.length
    )
    expect(
      new Set(geometryTools.map(({ refactoring }) => refactoring.id)).size
    ).toBe(geometryTools.length)
    for (const { tool, refactoring } of geometryTools)
      expect(tool.refactoring).toBe(refactoring.id)
  })

  it('covers every shared modeling codemod', () => {
    expect(Object.keys(modelingCommandStdLibDriftConfig).sort()).toEqual(
      Object.keys(modelingCommandCodemods).sort()
    )
  })

  it('validates every stdlib drift classification', () => {
    const unclassifiedArgs = Object.entries(modelingCommandStdLibDriftConfig)
      .flatMap(([commandName, driftConfig]) => {
        const config = driftConfig as StdLibCommandDriftConfig
        const omitted = new Set<string>(config.omittedStdLibArgs ?? [])
        const included = new Set<string>(config.deprecatedStdLibArgs ?? [])

        return stdLibCommandArgsForConfig(config)
          .filter((arg) => !arg.special && isDeprecatedStdLibArg(arg))
          .filter((arg) => !omitted.has(arg.name) && !included.has(arg.name))
          .map((arg) => `${commandName} (${config.stdLibName}).${arg.name}`)
      })
      .sort()

    expect(
      unclassifiedArgs,
      'Deprecated labeled KCL args must be listed in omittedStdLibArgs or deprecatedStdLibArgs.'
    ).toEqual([])

    for (const [commandName, driftConfig] of Object.entries(
      modelingCommandStdLibDriftConfig
    )) {
      const config = driftConfig as StdLibCommandDriftConfig
      const stdLibArgNames = new Set<string>(
        stdLibCommandArgsForConfig(config).map((arg) => arg.name)
      )
      const includedDeprecated = new Set<string>(
        config.deprecatedStdLibArgs ?? []
      )
      const pointAndClickArgNames = new Set<string>(
        pointAndClickStdLibArgs(config).map((arg) => arg.name)
      )
      const configuredNames = [
        ...(config.omittedStdLibArgs ?? []),
        ...(config.deprecatedStdLibArgs ?? []),
        ...Object.keys(config.argAliases ?? {}),
      ]

      expect(
        uniqueSorted(
          configuredNames.filter((argName) => !stdLibArgNames.has(argName))
        ),
        `${commandName} has stale or misspelled KCL argument exceptions.`
      ).toEqual([])

      expect(
        (config.omittedStdLibArgs ?? []).filter((argName) =>
          includedDeprecated.has(argName)
        ),
        `${commandName} cannot both omit and include the same deprecated KCL argument.`
      ).toEqual([])

      expect(
        (config.deprecatedStdLibArgs ?? []).filter((argName) => {
          const arg = stdLibCommandArgsForConfig(config).find(
            (candidate) => candidate.name === argName
          )
          return arg && !isDeprecatedStdLibArg(arg)
        }),
        `${commandName} lists active KCL arguments as deprecated.`
      ).toEqual([])

      expect(
        Object.keys(config.argAliases ?? {}).filter(
          (argName) => !pointAndClickArgNames.has(argName)
        ),
        `${commandName} aliases KCL arguments that are not exposed.`
      ).toEqual([])
    }
  })

  it('keeps command-bar args aligned with KCL stdlib signatures', () => {
    for (const [commandName, driftConfig] of Object.entries(
      modelingCommandStdLibDriftConfig
    ) as [string, StdLibCommandDriftConfig][]) {
      const commandConfig =
        modelingMachineCommandConfig[
          commandName as keyof typeof modelingMachineCommandConfig
        ]
      if (!commandConfig || isArray(commandConfig)) {
        throw new Error(`${commandName} should have a single command config`)
      }

      const stdLibCommand = STD_LIB_COMMANDS[driftConfig.stdLibName]
      expect(
        stdLibCommand,
        `${commandName} references missing stdlib function ${driftConfig.stdLibName}`
      ).toBeDefined()

      const editFlowArgs = driftConfig.editFlow ? ['nodeToEdit'] : []
      const expectedStdLibArgOrder = pointAndClickStdLibArgs(driftConfig).map(
        (arg) => driftConfig.argAliases?.[arg.name] ?? arg.name
      )
      const expectedArgs = uniqueSorted([
        ...expectedStdLibArgOrder,
        ...(driftConfig.uiOnlyArgs ?? []),
        ...editFlowArgs,
      ])
      const actualArgOrder = Object.keys(commandConfig.args ?? {})
      const actualArgs = uniqueSorted(actualArgOrder)

      expect(
        actualArgs,
        `${commandName} command args drifted from ${driftConfig.stdLibName}. Add a command arg, or document the intentional difference in modelingCommandStdLibDriftConfig.`
      ).toEqual(expectedArgs)

      if (driftConfig.flowArgOrder) {
        const actualFlowArgOrder = Object.entries(commandConfig.args ?? {})
          .filter(([, arg]) => {
            const { prepopulate, required, skip } = arg as {
              prepopulate?: unknown
              required?: unknown
              skip?: unknown
            }
            return (
              required === true ||
              typeof required === 'function' ||
              prepopulate === true ||
              skip === false
            )
          })
          .map(([argName]) => argName)

        expect(
          actualFlowArgOrder,
          `${commandName} command-bar flow arg order drifted from the legacy command-bar order.`
        ).toEqual(driftConfig.flowArgOrder)
      }
    }
  })

  it('only shows deprecated args when editing a command that already has them', () => {
    for (const commandName of Object.keys(modelingCommandStdLibDriftConfig)) {
      const commandConfig =
        modelingMachineCommandConfig[
          commandName as keyof typeof modelingMachineCommandConfig
        ]
      if (!commandConfig || isArray(commandConfig)) {
        throw new Error(`${commandName} should have a single command config`)
      }

      const commandArgs = (commandConfig.args ?? {}) as Record<
        string,
        CommandArgumentConfig<unknown, ModelingMachineContext>
      >

      for (const [argName, arg] of Object.entries(commandArgs)) {
        if (arg.status !== 'deprecated') {
          continue
        }

        const hidden = arg.hidden
        expect(
          typeof hidden,
          `${commandName}.${argName} should have a hidden predicate`
        ).toBe('function')
        if (typeof hidden !== 'function') {
          continue
        }

        expect(hidden({ argumentsToSubmit: {} })).toBe(true)
        expect(
          hidden({
            argumentsToSubmit: { nodeToEdit: [] },
          })
        ).toBe(true)
        expect(
          hidden({
            argumentsToSubmit: {
              nodeToEdit: [],
              [argName]: 'existing',
            },
          })
        ).toBe(false)
      }
    }
  })
})
