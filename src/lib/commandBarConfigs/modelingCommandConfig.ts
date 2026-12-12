import type {
  AxisDirectionPair,
  EntityType,
  OutputFormat3d,
  UnitLength,
} from '@kittycad/lib'
import type { Export3dFormat } from '@rust/kcl-lib/bindings/ModelingCmd'

import { angleLengthInfo } from '@src/components/Toolbar/angleLengthInfo'
import { findUniqueName } from '@src/lang/create'
import { validateGdtText } from '@src/lib/gdtTextValidation'
import { createModelingCodemodReviewValidation } from '@src/lang/modifyAst/modelingCodemod'
import { validateSolidEdgeSelections } from '@src/lang/modifyAst/validateSolidEdgeSelections'
import { transformAstSketchLines } from '@src/lang/std/sketchcombos'
import type { Artifact, PathToNode } from '@src/lang/wasm'
import { modelingCommandCodemods } from '@src/lib/commandBarConfigs/modelingCommandCodemods'
import {
  modelingStdLibCommandArgs,
  modelingStdLibCommandAvailable,
  modelingStdLibCommandStatus,
} from '@src/lib/commandBarConfigs/modelingCommandStdLib'
import {
  STD_LIB_COMMANDS,
  STD_LIB_ENUMS,
  stdLibEnumOptions,
} from '@src/lib/commandBarConfigs/modelingCommandStdLibCommands'
import type {
  CommandArgumentConfig,
  CommandArgumentOption,
  KclCommandValue,
  StateMachineCommandSetConfig,
} from '@src/lib/commandTypes'
import { isKclCommandValue } from '@src/lib/commandUtils'
import {
  DEFAULT_DEFAULT_LENGTH_UNIT,
  EXPORT_MODEL_ICON,
  EXPORT_MODEL_LABEL,
  KCL_AXIS_X,
  KCL_AXIS_Y,
  KCL_AXIS_Z,
  KCL_DEFAULT_CONSTANT_PREFIXES,
  KCL_DEFAULT_DATUM_REFS,
  KCL_DEFAULT_DEGREE,
  KCL_DEFAULT_FONT_SIZE,
  KCL_DEFAULT_INSTANCES,
  KCL_DEFAULT_LEADER_SCALE,
  KCL_DEFAULT_LENGTH,
  KCL_DEFAULT_ORIGIN,
  KCL_DEFAULT_ORIGIN_2D,
  KCL_DEFAULT_PRECISION,
  KCL_DEFAULT_ROTATE_ANGLE,
  KCL_DEFAULT_SCALE,
  KCL_DEFAULT_SCALE_FACTOR,
  KCL_DEFAULT_TOLERANCE,
  KCL_DEFAULT_TRANSLATE_X,
  KCL_DEFAULT_TRANSFORM,
  KCL_PLANE_XY,
  KCL_PLANE_XZ,
  KCL_PLANE_YZ,
  KCL_PRELUDE_BODY_TYPE_VALUES,
  KCL_PRELUDE_EXTRUDE_METHOD_VALUES,
} from '@src/lib/constants'
import type { components } from '@src/lib/machine-api'
import { isEnginePrimitiveSelection, isSelections } from '@src/lib/selections'
import { baseUnitLabels, baseUnitsUnion } from '@src/lib/settings/settingsTypes'
import { STEP_SCHEMA_LABELS, StepSchema } from '@src/lib/stepSchema'
import { err } from '@src/lib/trap'
import { hasProperty } from '@src/lib/utils'
import type { CommandBarContext } from '@src/machines/commandBarMachine'
import type { modelingMachine } from '@src/machines/modelingMachine'
import type { Selections } from '@src/machines/modelingSharedTypes'
import type {
  ModelingMachineContext,
  SketchTool,
} from '@src/machines/modelingSharedTypes'

import { getNextAvailableDatumName } from '@src/lang/modifyAst/gdt'
import type { StdLibModelingCommandSchema } from '@src/lib/commandBarConfigs/modelingCommandStdLibTypes'
import { capitaliseFC, isRecord } from '@src/lib/utils'
import { MODE_SKETCHING_COMMAND_SCOPE } from '@src/registry/contracts/commands'

export type { HelixModes } from '@src/lib/commandBarConfigs/modelingCommandStdLibTypes'

type OutputFormat = OutputFormat3d
type OutputTypeKey = OutputFormat['type']
type ExportType = Export3dFormat['type']
type ExtractStorageTypes<T> = T extends { storage?: infer U }
  ? NonNullable<U>
  : never
type StorageUnion = ExtractStorageTypes<OutputFormat>

function supportsExportOrientationAndScale(exportType: unknown): boolean {
  return exportType !== 'gltf' && exportType !== 'sldprt'
}

export const EXTRUSION_RESULTS = [
  'new',
  'add',
  'subtract',
  'intersect',
] as const

export const COMMAND_APPEARANCE_COLOR_DEFAULT = 'default'

const FRAME_PLANE_OPTIONS = Object.freeze([
  Object.freeze({ name: 'XY Plane', value: KCL_PLANE_XY, isCurrent: true }),
  Object.freeze({ name: 'XZ Plane', value: KCL_PLANE_XZ }),
  Object.freeze({ name: 'YZ Plane', value: KCL_PLANE_YZ }),
] as const)

// For all transforms and boolean commands
const objectSelection: {
  inputType: 'selection'
  selectionTypes: Artifact['type'][]
  selectionFilter: EntityType[]
  allowCodeReferences: boolean
} = {
  inputType: 'selection',
  selectionTypes: ['path', 'sweep', 'compositeSolid'],
  selectionFilter: ['object'],
  allowCodeReferences: true,
}

// For all surface modeling commands
const kclBodyTypeOptions = KCL_PRELUDE_BODY_TYPE_VALUES.map((value) => ({
  name: capitaliseFC(value.toLowerCase()),
  value,
}))

export function profileSelectionRequiresBodyType({
  argumentsToSubmit,
}: {
  argumentsToSubmit: Record<string, unknown>
}): boolean {
  const sketches = argumentsToSubmit.sketches
  if (!isSelections(sketches)) return false

  const hasOpenGraphSelection = sketches.graphSelections.some((selection) => {
    // Face API selections may intentionally omit the legacy artifact. Use
    // their entity reference so a closed region is not treated as an edge.
    if (selection.entityRef) {
      return (
        selection.entityRef.type === 'segment' ||
        selection.entityRef.type === 'solid2d_edge' ||
        selection.entityRef.type === 'edge'
      )
    }

    return (
      !selection.artifact ||
      selection.artifact.type === 'segment' ||
      selection.artifact.type === 'sweepEdge' ||
      selection.artifact.type === 'primitiveEdge'
    )
  })

  return (
    hasOpenGraphSelection ||
    sketches.otherSelections.some(
      (selection) =>
        isEnginePrimitiveSelection(selection) &&
        selection.primitiveType === 'edge'
    )
  )
}

export function extrudeSelectionRequiresBodyType(context: {
  argumentsToSubmit: Record<string, unknown>
}): boolean {
  if (!isKclCommandValue(context.argumentsToSubmit.length)) {
    return false
  }

  return profileSelectionRequiresBodyType(context)
}

export function extrudeSelectionRequiresMethod({
  argumentsToSubmit,
}: {
  argumentsToSubmit: Record<string, unknown>
}): boolean {
  if (!isKclCommandValue(argumentsToSubmit.length)) {
    return false
  }

  const sketches = argumentsToSubmit.sketches
  if (!isSelections(sketches)) return false

  return (
    sketches.graphSelections.some(
      (selection) =>
        selection.entityRef?.type === 'edge' ||
        selection.artifact?.type === 'sweepEdge' ||
        selection.artifact?.type === 'primitiveEdge'
    ) ||
    sketches.otherSelections.some(
      (selection) =>
        isEnginePrimitiveSelection(selection) &&
        selection.primitiveType === 'edge'
    )
  )
}

const validateSolidEdgeSelectionArg =
  (selectionKey: 'selection' | 'objects') =>
  async ({
    data,
    context,
    machineContext,
  }: {
    data: unknown
    context: CommandBarContext
    machineContext?: ModelingMachineContext
  }): Promise<boolean | string> => {
    // Editing preserves the original selection expression; recovered selections
    // are display-only and must not prevent parameter edits on legacy calls.
    if (context.argumentsToSubmit.nodeToEdit) return true
    // The command bar submits { [argumentName]: value }; dialogs validate value.
    const selections = hasProperty(data, selectionKey)
      ? data[selectionKey]
      : data
    if (!isSelections(selections) || !machineContext) return false
    const error = validateSolidEdgeSelections(
      selections,
      machineContext.kclManager.artifactGraph
    )
    return error ? error.message : true
  }

// Edit flows pass this as hidden command-bar metadata, not as a KCL stdlib arg.
type CommandBarEditFlowArgs = {
  nodeToEdit?: PathToNode
}

type WithCommandBarEditFlowArgs<Schema> = {
  [CommandName in keyof Schema]: Schema[CommandName] & CommandBarEditFlowArgs
}

const isEditingNode = (context: {
  argumentsToSubmit: Record<string, unknown>
}) => Boolean(context.argumentsToSubmit.nodeToEdit)

const isDirectedNamedViewCamera = (context: {
  argumentsToSubmit: Record<string, unknown>
}) => context.argumentsToSubmit.cameraMode === 'directed'

const isEditingNodeSelection = (context: {
  argumentsToSubmit: Record<string, unknown>
  selectedCommand?: { useModelingDialog?: boolean }
}) =>
  isEditingNode(context) && context.selectedCommand?.useModelingDialog !== true

export type ModelingCommandSchema = {
  'Enter sketch': { forceNewSketch?: boolean }
  Export: {
    type: ExportType
    storage?: StorageUnion
    schema?: StepSchema
    up?: AxisDirectionPair['axis']
    scale?: UnitLength
  }
  Make: {
    machine: components['schemas']['MachineInfoResponse']
  }
  'change tool': {
    tool: SketchTool
  }
  'Constrain length': {
    selection: Selections
    length: KclCommandValue
  }
  'Constrain with named value': {
    currentValue: {
      valueText: string
      pathToNode: PathToNode
      variableName: string
    }
    namedValue: KclCommandValue
  }
  'Prompt-to-edit': {
    prompt: string
    selection: Selections
  }
  // TODO: {} means any non-nullish value. This is probably not what we want.
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  'Delete selection': {}
} & WithCommandBarEditFlowArgs<StdLibModelingCommandSchema>

const kclDatumArrayToInput = (value: string) => {
  const trimmed = value.trim()
  const quotedDatumRefs = [...trimmed.matchAll(/["']([^"']+)["']/g)].map(
    ([, datumRef]) => datumRef
  )
  if (quotedDatumRefs.length > 0) {
    return quotedDatumRefs.join(', ')
  }

  return trimmed
}

const datumInputToKclArray = (value: string) => {
  const trimmed = value.trim()
  if (
    trimmed === '' ||
    trimmed.startsWith('[') ||
    trimmed.startsWith('"') ||
    trimmed.startsWith("'")
  ) {
    return trimmed
  }

  const datumRefs = trimmed
    .split(',')
    .map((datumRef) => datumRef.trim())
    .filter(Boolean)
  const isDatumRefList = datumRefs.every((datumRef) =>
    /^[A-Z][A-Z0-9_-]*$/.test(datumRef)
  )
  if (!isDatumRefList) {
    return trimmed
  }

  return `[${datumRefs.map((datumRef) => JSON.stringify(datumRef)).join(', ')}]`
}

const isKclValueSummary = (
  value: unknown
): value is Pick<KclCommandValue, 'valueText' | 'valueCalculated'> =>
  Boolean(
    value &&
      typeof value === 'object' &&
      'valueText' in value &&
      'valueCalculated' in value
  )

const summarizeDatumKclValue = (value: unknown) =>
  isKclValueSummary(value)
    ? kclDatumArrayToInput(
        value.valueCalculated === 'NAN'
          ? value.valueText
          : value.valueCalculated
      )
    : ''

export const getDefaultGdtTolerance = (
  _commandBarContext: unknown,
  modelingContext?: ModelingMachineContext
) => {
  const defaultLengthUnit =
    modelingContext?.kclManager.fileSettings.defaultLengthUnit ||
    DEFAULT_DEFAULT_LENGTH_UNIT
  return `${KCL_DEFAULT_TOLERANCE}${defaultLengthUnit}`
}

const summarizeGdtToleranceKclValue = (value: unknown) =>
  isKclValueSummary(value) ? value.valueText : ''

const gdtToleranceProps = {
  inputType: 'kcl',
  defaultValue: getDefaultGdtTolerance,
  valueSummary: summarizeGdtToleranceKclValue,
  required: true,
} satisfies CommandArgumentConfig<KclCommandValue, ModelingMachineContext>

const datumsProps = {
  inputType: 'kcl',
  defaultValue: KCL_DEFAULT_DATUM_REFS,
  allowArrays: true,
  allowStringArrays: true,
  allowUncalculated: true,
  inputToKclValue: datumInputToKclArray,
  kclValueToInput: kclDatumArrayToInput,
  valueSummary: summarizeDatumKclValue,
  required: false,
  description: 'Comma separated list of 1-3 characters',
} satisfies CommandArgumentConfig<KclCommandValue, ModelingMachineContext>

const gdtFrameDisplayArgOverrides = {
  framePosition: {
    defaultValue: KCL_DEFAULT_ORIGIN_2D,
  },
  framePlane: {
    inputType: 'options',
    defaultValue: KCL_PLANE_XY,
    options: FRAME_PLANE_OPTIONS,
  },
  leaderScale: {
    defaultValue: KCL_DEFAULT_LEADER_SCALE,
  },
  fontSize: {
    defaultValue: KCL_DEFAULT_FONT_SIZE,
  },
} as const

const gdtFrameArgOverrides = {
  precision: {
    defaultValue: KCL_DEFAULT_PRECISION,
  },
  ...gdtFrameDisplayArgOverrides,
} as const

export const modelingMachineCommandConfig: StateMachineCommandSetConfig<
  typeof modelingMachine,
  ModelingCommandSchema
> = {
  'Enter sketch': {
    forceCommandBar: true,
    description: 'Enter sketch mode.',
    icon: 'sketch',
  },
  'change tool': [
    {
      scopes: [MODE_SKETCHING_COMMAND_SCOPE],
      description: 'Start drawing straight lines.',
      icon: 'line',
      displayName: 'Line',
      forceCommandBar: true,
      args: {
        tool: {
          defaultValue: 'line',
          required: true,
          skip: true,
          inputType: 'string',
        },
      },
    },
    {
      scopes: [MODE_SKETCHING_COMMAND_SCOPE],
      description: 'Start drawing an arc tangent to the current segment.',
      icon: 'arc',
      displayName: 'Tangential Arc',
      forceCommandBar: true,
      args: {
        tool: {
          defaultValue: 'tangentialArc',
          required: true,
          skip: true,
          inputType: 'string',
        },
      },
    },
    {
      scopes: [MODE_SKETCHING_COMMAND_SCOPE],
      description: 'Start drawing a rectangle.',
      icon: 'rectangle',
      displayName: 'Rectangle',
      forceCommandBar: true,
      args: {
        tool: {
          defaultValue: 'rectangle',
          required: true,
          skip: true,
          inputType: 'string',
        },
      },
    },
  ],
  Export: {
    displayName: EXPORT_MODEL_LABEL,
    forceCommandBar: true,
    description: 'Export the current model.',
    icon: EXPORT_MODEL_ICON,
    needsReview: true,
    args: {
      type: {
        inputType: 'options',
        defaultValue: 'gltf',
        required: true,
        options: (_, context) => {
          const options: CommandArgumentOption<ExportType>[] = [
            { name: 'glTF', isCurrent: true, value: 'gltf' },
            { name: 'OBJ', isCurrent: false, value: 'obj' },
            { name: 'STL', isCurrent: false, value: 'stl' },
            { name: 'STEP', isCurrent: false, value: 'step' },
            { name: 'PLY', isCurrent: false, value: 'ply' },
            { name: '3DM', isCurrent: false, value: 'rhino' },
          ]
          if (context?.canExportSolidWorks?.()) {
            options.push({
              name: 'SLDPRT',
              isCurrent: false,
              value: 'sldprt',
            })
          }
          return options
        },
      },
      storage: {
        inputType: 'options',
        defaultValue: (c) => {
          switch (c.argumentsToSubmit.type) {
            case 'gltf':
              return 'binary'
            case 'stl':
              return 'ascii'
            case 'ply':
              return 'ascii'
            default:
              return undefined
          }
        },
        skip: true,
        required: (commandContext) =>
          ['gltf', 'stl', 'ply'].includes(
            commandContext.argumentsToSubmit.type as string
          ),
        hidden: (commandContext) =>
          !['gltf', 'stl', 'ply'].includes(
            commandContext.argumentsToSubmit.type as string
          ),
        options: (commandContext) => {
          const type = commandContext.argumentsToSubmit.type as
            | OutputTypeKey
            | undefined

          switch (type) {
            case 'gltf':
              return [
                { name: 'binary', isCurrent: true, value: 'binary' },
                { name: 'embedded', isCurrent: false, value: 'embedded' },
                { name: 'standard', isCurrent: false, value: 'standard' },
              ]
            case 'stl':
              return [
                { name: 'binary', isCurrent: false, value: 'binary' },
                { name: 'ascii', isCurrent: true, value: 'ascii' },
              ]
            case 'ply':
              return [
                { name: 'ascii', isCurrent: true, value: 'ascii' },
                {
                  name: 'binary_big_endian',
                  isCurrent: false,
                  value: 'binary_big_endian',
                },
                {
                  name: 'binary_little_endian',
                  isCurrent: false,
                  value: 'binary_little_endian',
                },
              ]
            case undefined:
            case 'step':
            case 'obj':
            case 'fbx':
            case 'rhino':
            default:
              return []
          }
        },
      },
      schema: {
        inputType: 'options',
        displayName: 'Schema',
        required: false,
        prepopulate: true,
        defaultValue: StepSchema.Ap242,
        hidden: (commandContext) =>
          commandContext.argumentsToSubmit.type !== 'step',
        options: (commandContext) => {
          const schema =
            commandContext.argumentsToSubmit.schema ?? StepSchema.Ap242
          return Object.values(StepSchema).map((value) => ({
            name: STEP_SCHEMA_LABELS[value],
            value,
            isCurrent: schema === value,
          }))
        },
      },
      up: {
        inputType: 'options',
        displayName: 'Up',
        required: false,
        prepopulate: true,
        hidden: (commandContext) =>
          !supportsExportOrientationAndScale(
            commandContext.argumentsToSubmit.type
          ),
        defaultValue: 'z',
        options: (commandContext) => {
          const currentUp =
            (commandContext.argumentsToSubmit.up as
              | AxisDirectionPair['axis']
              | undefined) ?? 'z'
          return [
            { name: 'Z+', isCurrent: currentUp === 'z', value: 'z' },
            { name: 'Y+', isCurrent: currentUp === 'y', value: 'y' },
          ]
        },
        valueSummary: (value) =>
          value === undefined ? 'Z+' : `${value.toUpperCase()}+`,
      },
      scale: {
        inputType: 'options',
        displayName: 'Scale',
        required: false,
        prepopulate: true,
        hidden: (commandContext) =>
          !supportsExportOrientationAndScale(
            commandContext.argumentsToSubmit.type
          ),
        defaultValue: (commandContext) => {
          const machineContext =
            commandContext.selectedCommand?.machineActor?.getSnapshot()
              .context as ModelingMachineContext | undefined
          return (
            machineContext?.store.defaultUnit?.current ??
            DEFAULT_DEFAULT_LENGTH_UNIT
          )
        },
        options: (commandContext, machineContext) => {
          const submittedScale = commandContext.argumentsToSubmit.scale
          const resolvedSubmittedScale =
            typeof submittedScale === 'function'
              ? (
                  submittedScale as (
                    context: typeof commandContext
                  ) => UnitLength
                )(commandContext)
              : (submittedScale as UnitLength | undefined)

          const currentScale =
            resolvedSubmittedScale ??
            machineContext?.store.defaultUnit?.current ??
            DEFAULT_DEFAULT_LENGTH_UNIT

          return baseUnitsUnion.map((unit) => ({
            name: baseUnitLabels[unit],
            value: unit,
            isCurrent: unit === currentScale,
          }))
        },
      },
    },
  },
  Make: {
    hide: 'web',
    displayName: 'Make',
    description:
      'Export the current part and send to a 3D printer on the network.',
    icon: 'printer3d',
    needsReview: true,
    args: {
      machine: {
        inputType: 'options',
        required: true,
        valueSummary: (machine: components['schemas']['MachineInfoResponse']) =>
          machine.make_model.model ||
          machine.make_model.manufacturer ||
          'Unknown Machine',
        options: (commandBarContext) => {
          return Object.values(
            commandBarContext.machineManager?.machines || []
          ).map((machine: components['schemas']['MachineInfoResponse']) => ({
            name:
              `${machine.id} (${
                machine.make_model.model || machine.make_model.manufacturer
              }) (${machine.state.state})` +
              (machine.hardware_configuration &&
              machine.hardware_configuration.type !== 'none' &&
              machine.hardware_configuration.config.nozzle_diameter
                ? ` - Nozzle Diameter: ${machine.hardware_configuration.config.nozzle_diameter}`
                : '') +
              (machine.hardware_configuration &&
              machine.hardware_configuration.type !== 'none' &&
              machine.hardware_configuration.config.filaments &&
              machine.hardware_configuration.config.filaments[0]
                ? ` - ${
                    machine.hardware_configuration.config.filaments[0].name
                  } #${
                    machine.hardware_configuration.config &&
                    machine.hardware_configuration.config.filaments[0].color?.slice(
                      0,
                      6
                    )
                  }`
                : ''),
            isCurrent: false,
            disabled: machine.state.state !== 'idle',
            value: machine,
          }))
        },
        defaultValue: (commandBarContext) => {
          return Object.values(
            commandBarContext.machineManager.machines || []
          )[0]
        },
      },
    },
  },
  'Named View': {
    icon: 'namedView',
    available: (context) =>
      modelingStdLibCommandAvailable('Named View', context),
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods['Named View']
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['Named View']>(
      'Named View',
      {
        overrides: {
          cameraMode: {
            inputType: 'options',
            required: true,
            defaultValue: 'oriented',
            documentation:
              '**Oriented** uses a standard camera orientation, such as Front, Top, or Isometric.\n\n**Directed** saves a custom camera view. Orbit, pan, and zoom to the view you want, then click **Capture camera**.',
            options: [
              STD_LIB_COMMANDS['view::oriented'],
              STD_LIB_COMMANDS['view::directed'],
            ].map(({ name }) => ({
              name: capitaliseFC(name),
              value: name,
            })),
          },
          camera: {
            inputType: 'camera',
            required: isDirectedNamedViewCamera,
            hidden: (context) => !isDirectedNamedViewCamera(context),
            valueSummary: (value) =>
              isRecord(value) && 'type' in value
                ? 'Saved camera'
                : 'Captured camera',
          },
          orientation: {
            inputType: 'options',
            required: (context) => !isDirectedNamedViewCamera(context),
            hidden: isDirectedNamedViewCamera,
            prepopulate: true,
            defaultValue: 'Isometric',
            options: stdLibEnumOptions(
              STD_LIB_ENUMS['view::Orientation'],
              'Isometric'
            ),
          },
          projection: {
            inputType: 'options',
            required: (context) => !isDirectedNamedViewCamera(context),
            hidden: isDirectedNamedViewCamera,
            prepopulate: true,
            defaultValue: 'Orthographic',
            options: stdLibEnumOptions(
              STD_LIB_ENUMS['view::Projection'],
              'Orthographic'
            ),
          },
          baseline: {
            inputType: 'options',
            defaultValue: 'Show',
            options: stdLibEnumOptions(
              STD_LIB_ENUMS['view::Visibility'],
              'Show',
              {
                Show: 'Show all',
                Hide: 'Hide all',
              }
            ),
          },
          except: {
            inputType: 'selection',
            displayName: 'Exceptions',
            selectionFilter: ['object'],
            selectionTypes: [
              'path',
              'pathRegion',
              'sketchBlock',
              'sweep',
              'compositeSolid',
              'gdtAnnotation',
              'helix',
              'plane',
              'importedGeometry',
            ],
            multiple: true,
          },
          target: {
            hidden: isDirectedNamedViewCamera,
            dialog: { advanced: true },
          },
          distance: {
            hidden: isDirectedNamedViewCamera,
            dialog: { advanced: true },
          },
        },
      }
    ),
  },
  Extrude: {
    icon: 'extrude',
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods.Extrude
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['Extrude']>(
      'Extrude',
      {
        overrides: {
          sketches: {
            inputType: 'selection',
            displayName: 'Profiles',
            selectionTypes: [
              'solid2d',
              'segment',
              'sweepEdge',
              'primitiveEdge',
              'enginePrimitiveEdge',
              'cap',
              'wall',
              'pathRegion',
              'engineRegion',
            ],
            multiple: true,
            hidden: isEditingNodeSelection,
          },
          length: {
            defaultValue: KCL_DEFAULT_LENGTH,
            prepopulate: true,
          },
          to: {
            inputType: 'selection',
            // TODO: add edgeCut during https://github.com/KittyCAD/modeling-app/issues/8831
            selectionTypes: ['cap', 'wall'],
            clearSelectionFirst: true,
            multiple: false,
            description: 'Only parallel faces are supported for now.',
            hidden: isEditingNodeSelection,
          },
          tagStart: {
            dialog: { advanced: true },
            // TODO: add validation like for Clone command
          },
          twistCenter: {
            dialog: { advanced: true },
            defaultValue: KCL_DEFAULT_ORIGIN_2D,
          },
          direction: {
            dialog: { advanced: true },
            inputType: 'selection',
            selectionTypes: [
              'segment',
              'sweepEdge',
              'primitiveEdge',
              'enginePrimitiveEdge',
            ],
            multiple: false,
            clearSelectionFirst: true,
            hidden: isEditingNodeSelection,
          },
          tagEnd: { dialog: { advanced: true } },
          draftAngle: { dialog: { advanced: true } },
          twistAngle: { dialog: { advanced: true } },
          twistAngleStep: { dialog: { advanced: true } },
          hideSeams: { dialog: { advanced: true } },
          method: {
            inputType: 'options',
            required: extrudeSelectionRequiresMethod,
            options: KCL_PRELUDE_EXTRUDE_METHOD_VALUES.map((value) => ({
              name: capitaliseFC(value.toLowerCase()),
              value,
            })),
          },
          bodyType: {
            inputType: 'options',
            required: extrudeSelectionRequiresBodyType,
            options: kclBodyTypeOptions,
          },
        },
      }
    ),
  },
  Sweep: {
    icon: 'sweep',
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods.Sweep
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['Sweep']>('Sweep', {
      overrides: {
        sketches: {
          inputType: 'selection',
          displayName: 'Profiles',
          selectionTypes: [
            'solid2d',
            'segment',
            'cap',
            'wall',
            'pathRegion',
            'engineRegion',
          ],
          multiple: true,
          hidden: isEditingNodeSelection,
        },
        path: {
          inputType: 'selection',
          selectionTypes: ['segment', 'path', 'helix'],
          clearSelectionFirst: true,
          multiple: true,
          hidden: isEditingNodeSelection,
        },
        relativeTo: {
          dialog: { advanced: true },
          inputType: 'options',
          options: [
            { name: 'Sketch Plane', value: 'SKETCH_PLANE' },
            { name: 'Trajectory Curve', value: 'TRAJECTORY' },
          ],
        },
        translateProfileToPath: {
          inputType: 'boolean',
          required: false,
        },
        orientProfilePerpendicular: {
          inputType: 'boolean',
          required: false,
        },
        bodyType: {
          inputType: 'options',
          required: profileSelectionRequiresBodyType,
          options: kclBodyTypeOptions,
        },
        version: {
          dialog: { advanced: true },
          inputType: 'kcl',
          description:
            'Sweep algorithm version. 0 lets the engine choose; 1 is original; 2 is newer.',
          defaultValue: '2',
          required: false,
        },
        sectional: { dialog: { advanced: true } },
        tolerance: { dialog: { advanced: true } },
        tagStart: { dialog: { advanced: true } },
        tagEnd: { dialog: { advanced: true } },
      },
    }),
  },
  Loft: {
    icon: 'loft',
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods.Loft
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['Loft']>('Loft', {
      overrides: {
        sketches: {
          inputType: 'selection',
          displayName: 'Profiles',
          selectionTypes: ['solid2d', 'segment', 'pathRegion', 'engineRegion'],
          multiple: true,
          hidden: isEditingNodeSelection,
        },
        bodyType: {
          inputType: 'options',
          required: profileSelectionRequiresBodyType,
          options: kclBodyTypeOptions,
        },
        vDegree: { dialog: { advanced: true } },
        bezApproximateRational: { dialog: { advanced: true } },
        baseCurveIndex: { dialog: { advanced: true } },
        tolerance: { dialog: { advanced: true } },
        tagStart: { dialog: { advanced: true } },
        tagEnd: { dialog: { advanced: true } },
      },
    }),
  },
  Revolve: {
    icon: 'revolve',
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods.Revolve
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['Revolve']>(
      'Revolve',
      {
        overrides: {
          sketches: {
            inputType: 'selection',
            displayName: 'Profiles',
            selectionTypes: [
              'solid2d',
              'segment',
              'pathRegion',
              'engineRegion',
            ],
            multiple: true,
            hidden: isEditingNodeSelection,
          },
          axisOrEdge: {
            inputType: 'options',
            required: true,
            defaultValue: 'Axis',
            options: [
              { name: 'Sketch Axis', isCurrent: true, value: 'Axis' },
              { name: 'Edge', isCurrent: false, value: 'Edge' },
            ],
            hidden: isEditingNode,
          },
          axis: {
            required: (context) =>
              ['Axis'].includes(context.argumentsToSubmit.axisOrEdge as string),
            hidden: (context: {
              argumentsToSubmit: Record<string, unknown>
              selectedCommand?: { useModelingDialog?: boolean }
            }) =>
              context.selectedCommand?.useModelingDialog === true &&
              context.argumentsToSubmit.axisOrEdge === 'Edge' &&
              !isEditingNode(context),
            inputType: 'options',
            displayName: 'Sketch Axis',
            options: [
              { name: 'X Axis', isCurrent: true, value: 'X' },
              { name: 'Y Axis', isCurrent: false, value: 'Y' },
            ],
          },
          edge: {
            required: (context) =>
              ['Edge'].includes(context.argumentsToSubmit.axisOrEdge as string),
            inputType: 'selection',
            selectionTypes: ['segment', 'sweepEdge', 'edgeCutEdge'],
            multiple: false,
            hidden: (context) =>
              isEditingNode(context) ||
              !['Edge'].includes(
                context.argumentsToSubmit.axisOrEdge as string
              ),
          },
          angle: {
            defaultValue: KCL_DEFAULT_DEGREE,
            required: true,
          },
          tolerance: { dialog: { advanced: true } },
          tagStart: { dialog: { advanced: true } },
          tagEnd: { dialog: { advanced: true } },
          bodyType: {
            inputType: 'options',
            required: profileSelectionRequiresBodyType,
            options: kclBodyTypeOptions,
          },
        },
      }
    ),
  },
  Shell: {
    icon: 'shell',
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods.Shell
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['Shell']>('Shell', {
      overrides: {
        faces: {
          inputType: 'selection',
          selectionTypes: ['cap', 'wall'],
          multiple: true,
          hidden: isEditingNodeSelection,
        },
        thickness: {
          defaultValue: KCL_DEFAULT_LENGTH,
        },
      },
    }),
  },
  Hole: {
    icon: 'hole',
    needsReview: true,
    reviewMessage:
      'The argument cutAt specifies where to place the hole given as absolute coordinates in the global scene. Point selection will be allowed in the future, and more hole bottoms and hole types are coming soon.',
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods.Hole
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['Hole']>('Hole', {
      overrides: {
        face: {
          inputType: 'selection',
          selectionTypes: ['cap', 'wall', 'edgeCut'],
          multiple: false,
          hidden: isEditingNodeSelection,
        },
        cutAt: {
          inputType: 'vector2d', // TODO: see if we can make the KCL arg Point2d
          defaultValue: KCL_DEFAULT_ORIGIN_2D,
        },
        holeBody: {
          inputType: 'options',
          options: [{ name: 'Blind', isCurrent: true, value: 'blind' }],
        },
        blindDepth: {
          inputType: 'kcl',
          required: (context) =>
            ['blind'].includes(context.argumentsToSubmit.holeBody as string),
          hidden: (context) =>
            !['blind'].includes(context.argumentsToSubmit.holeBody as string),
          defaultValue: '2',
        },
        blindDiameter: {
          inputType: 'kcl',
          required: (context) =>
            ['blind'].includes(context.argumentsToSubmit.holeBody as string),
          hidden: (context) =>
            !['blind'].includes(context.argumentsToSubmit.holeBody as string),
          defaultValue: '1',
        },
        holeType: {
          inputType: 'options',
          options: [
            { name: 'Simple', isCurrent: true, value: 'simple' },
            { name: 'Counterbore', isCurrent: true, value: 'counterbore' },
            { name: 'Countersink', isCurrent: true, value: 'countersink' },
          ],
        },
        counterboreDepth: {
          inputType: 'kcl',
          required: (context) =>
            ['counterbore'].includes(
              context.argumentsToSubmit.holeType as string
            ),
          hidden: (context) =>
            !['counterbore'].includes(
              context.argumentsToSubmit.holeType as string
            ),
          defaultValue: '1',
        },
        counterboreDiameter: {
          inputType: 'kcl',
          required: (context) =>
            ['counterbore'].includes(
              context.argumentsToSubmit.holeType as string
            ),
          hidden: (context) =>
            !['counterbore'].includes(
              context.argumentsToSubmit.holeType as string
            ),
          defaultValue: '2',
        },
        countersinkAngle: {
          inputType: 'kcl',
          required: (context) =>
            ['countersink'].includes(
              context.argumentsToSubmit.holeType as string
            ),
          hidden: (context) =>
            !['countersink'].includes(
              context.argumentsToSubmit.holeType as string
            ),
          defaultValue: '90deg',
        },
        countersinkDiameter: {
          inputType: 'kcl',
          required: (context) =>
            ['countersink'].includes(
              context.argumentsToSubmit.holeType as string
            ),
          hidden: (context) =>
            !['countersink'].includes(
              context.argumentsToSubmit.holeType as string
            ),
          defaultValue: '2',
        },
        countersinkHeadClearance: {
          inputType: 'kcl',
          required: false,
          hidden: (context) =>
            !['countersink'].includes(
              context.argumentsToSubmit.holeType as string
            ),
          defaultValue: '0',
        },
        holeBottom: {
          inputType: 'options',
          options: [
            { name: 'Flat', isCurrent: true, value: 'flat' },
            { name: 'Drill', isCurrent: false, value: 'drill' },
          ],
        },
        drillPointAngle: {
          inputType: 'kcl',
          required: (context) =>
            ['drill'].includes(context.argumentsToSubmit.holeBottom as string),
          hidden: (context) =>
            !['drill'].includes(context.argumentsToSubmit.holeBottom as string),
          defaultValue: '110deg',
        },
      },
    }),
  },
  'Boolean Subtract': {
    icon: 'booleanSubtract',
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods['Boolean Subtract']
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['Boolean Subtract']>(
      'Boolean Subtract',
      {
        overrides: {
          solids: {
            ...objectSelection,
            multiple: true,
            hidden: isEditingNodeSelection,
          },
          tools: {
            ...objectSelection,
            clearSelectionFirst: true,
            multiple: true,
            hidden: isEditingNodeSelection,
          },
        },
      }
    ),
  },
  'Boolean Union': {
    icon: 'booleanUnion',
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods['Boolean Union']
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['Boolean Union']>(
      'Boolean Union',
      {
        overrides: {
          solids: {
            ...objectSelection,
            multiple: true,
            skip: false,
            hidden: isEditingNodeSelection,
          },
        },
      }
    ),
  },
  'Boolean Intersect': {
    icon: 'booleanIntersect',
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods['Boolean Intersect']
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['Boolean Intersect']>(
      'Boolean Intersect',
      {
        overrides: {
          solids: {
            ...objectSelection,
            multiple: true,
            skip: false,
            hidden: isEditingNodeSelection,
          },
        },
      }
    ),
  },
  'Boolean Split': {
    icon: 'split',
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods['Boolean Split']
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['Boolean Split']>(
      'Boolean Split',
      {
        overrides: {
          targets: {
            ...objectSelection,
            multiple: true,
            hidden: isEditingNodeSelection,
          },
          tools: {
            ...objectSelection,
            clearSelectionFirst: true,
            multiple: true,
            hidden: isEditingNodeSelection,
          },
        },
      }
    ),
  },
  'Offset plane': {
    icon: 'plane',
    displayName: 'Offset Plane',
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods['Offset plane']
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['Offset plane']>(
      'Offset plane',
      {
        overrides: {
          plane: {
            inputType: 'selection',
            selectionTypes: [
              'plane',
              'planeOfFace',
              'cap',
              'wall',
              'edgeCut',
              'enginePrimitiveFace',
              'primitiveFace',
            ],
            multiple: false,
            hidden: isEditingNodeSelection,
          },
          offset: {
            defaultValue: KCL_DEFAULT_LENGTH,
          },
        },
      }
    ),
  },
  Helix: {
    icon: 'helix',
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods.Helix
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['Helix']>('Helix', {
      overrides: {
        mode: {
          inputType: 'options',
          required: true,
          defaultValue: 'Axis',
          options: [
            { name: 'Axis', isCurrent: true, value: 'Axis' },
            { name: 'Edge', isCurrent: false, value: 'Edge' },
            { name: 'Cylinder', isCurrent: false, value: 'Cylinder' },
          ],
          hidden: isEditingNode,
        },
        axis: {
          inputType: 'options',
          options: [
            { name: 'X Axis', value: 'X' },
            { name: 'Y Axis', value: 'Y' },
            { name: 'Z Axis', value: 'Z' },
          ],
          required: (context) =>
            ['Axis'].includes(context.argumentsToSubmit.mode as string),
          hidden: (context) =>
            !['Axis'].includes(context.argumentsToSubmit.mode as string),
        },
        edge: {
          inputType: 'selection',
          selectionTypes: ['segment', 'sweepEdge'],
          multiple: false,
          required: (context) =>
            ['Edge'].includes(context.argumentsToSubmit.mode as string),
          hidden: (context) =>
            isEditingNode(context) ||
            !['Edge'].includes(context.argumentsToSubmit.mode as string),
        },
        cylinder: {
          selectionTypes: ['path', 'sweep', 'compositeSolid', 'pathRegion'],
          selectionFilter: ['object'],
          inputType: 'selection',
          multiple: false,
          required: (context) =>
            ['Cylinder'].includes(context.argumentsToSubmit.mode as string),
          hidden: (context) =>
            isEditingNode(context) ||
            !['Cylinder'].includes(context.argumentsToSubmit.mode as string),
        },
        revolutions: {
          defaultValue: '1',
        },
        angleStart: {
          defaultValue: KCL_DEFAULT_DEGREE,
        },
        radius: {
          defaultValue: KCL_DEFAULT_LENGTH,
          required: (context) =>
            !['Cylinder'].includes(context.argumentsToSubmit.mode as string),
          hidden: (context) =>
            ['Cylinder'].includes(context.argumentsToSubmit.mode as string),
        },
        length: {
          defaultValue: KCL_DEFAULT_LENGTH,
          required: (commandContext) =>
            ['Axis'].includes(commandContext.argumentsToSubmit.mode as string),
          // No need for hidden here, as it works with all modes
        },
        ccw: {
          displayName: 'CounterClockWise',
        },
      },
    }),
  },
  'Helical Gear': {
    icon: 'gear',
    needsReview: true,
    status: modelingStdLibCommandStatus('Helical Gear'),
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods['Helical Gear']
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['Helical Gear']>(
      'Helical Gear',
      {
        overrides: {
          nTeeth: {
            defaultValue: '10',
          },
          module: {
            defaultValue: '2',
          },
          pressureAngle: {
            defaultValue: '20deg',
          },
          helixAngle: {
            defaultValue: '35deg',
          },
          gearHeight: {
            defaultValue: '7',
          },
        },
      }
    ),
  },
  'Herringbone Gear': {
    icon: 'gear',
    needsReview: true,
    status: modelingStdLibCommandStatus('Herringbone Gear'),
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods['Herringbone Gear']
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['Herringbone Gear']>(
      'Herringbone Gear',
      {
        overrides: {
          nTeeth: {
            defaultValue: '10',
          },
          module: {
            defaultValue: '2',
          },
          pressureAngle: {
            defaultValue: '20deg',
          },
          gearHeight: {
            defaultValue: '5',
          },
          helixAngle: {
            defaultValue: '40deg',
          },
        },
      }
    ),
  },
  'Spur Gear': {
    icon: 'gear',
    needsReview: true,
    status: modelingStdLibCommandStatus('Spur Gear'),
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods['Spur Gear']
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['Spur Gear']>(
      'Spur Gear',
      {
        overrides: {
          nTeeth: {
            defaultValue: '21',
          },
          module: {
            defaultValue: '1.5',
          },
          pressureAngle: {
            defaultValue: '14deg',
          },
          gearHeight: {
            defaultValue: '6',
          },
        },
      }
    ),
  },
  'Ring Gear': {
    icon: 'gear',
    needsReview: true,
    status: modelingStdLibCommandStatus('Ring Gear'),
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods['Ring Gear']
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['Ring Gear']>(
      'Ring Gear',
      {
        overrides: {
          nTeeth: {
            defaultValue: '40',
          },
          module: {
            defaultValue: '1.5',
          },
          pressureAngle: {
            defaultValue: '14deg',
          },
          helixAngle: {
            defaultValue: '-25deg',
          },
          gearHeight: {
            defaultValue: '5',
          },
        },
      }
    ),
  },
  Fillet: {
    icon: 'fillet3d',
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods.Fillet
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['Fillet']>('Fillet', {
      overrides: {
        selection: {
          inputType: 'selection',
          validation: validateSolidEdgeSelectionArg('selection'),
          selectionTypes: [
            'segment',
            'sweepEdge',
            'primitiveEdge',
            'enginePrimitiveEdge',
          ],
          multiple: true,
          required: true,
          skip: false,
          hidden: isEditingNodeSelection,
        },
        radius: {
          defaultValue: KCL_DEFAULT_LENGTH,
        },
        version: {
          description:
            'Edge cut algorithm version. 0 lets the engine choose; 1 is original; 2 is newer.',
          defaultValue: '1',
        },
      },
    }),
  },
  Chamfer: {
    icon: 'chamfer3d',
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods.Chamfer
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['Chamfer']>(
      'Chamfer',
      {
        overrides: {
          selection: {
            inputType: 'selection',
            validation: validateSolidEdgeSelectionArg('selection'),
            selectionTypes: [
              'segment',
              'sweepEdge',
              'primitiveEdge',
              'enginePrimitiveEdge',
            ],
            multiple: true,
            required: true,
            skip: false,
            hidden: isEditingNodeSelection,
          },
          length: {
            defaultValue: KCL_DEFAULT_LENGTH,
          },
          secondLength: {
            defaultValue: KCL_DEFAULT_LENGTH,
          },
          angle: {
            defaultValue: KCL_DEFAULT_DEGREE,
          },
          version: {
            description:
              'Edge cut algorithm version. 0 lets the engine choose; 1 is original; 2 is newer.',
            defaultValue: '1',
          },
        },
      }
    ),
  },
  'Constrain length': {
    forceCommandBar: true,
    scopes: [MODE_SKETCHING_COMMAND_SCOPE],
    description: 'Constrain the length of one or more segments.',
    icon: 'dimension',
    args: {
      selection: {
        inputType: 'selection',
        selectionTypes: ['segment'],
        multiple: false,
        required: true,
        skip: true,
      },
      length: {
        inputType: 'kcl',
        required: true,
        createVariable: 'byDefault',
        defaultValue(_, machineContext, wasmInstance) {
          const selectionRanges = machineContext?.selectionRanges
          if (!selectionRanges || !wasmInstance) return KCL_DEFAULT_LENGTH
          const angleLength = angleLengthInfo({
            selectionRanges,
            angleOrLength: 'setLength',
            kclManager: machineContext.kclManager,
            wasmInstance,
          })
          if (err(angleLength) || !wasmInstance) return KCL_DEFAULT_LENGTH
          const { transforms } = angleLength

          // QUESTION: is it okay to reference kclManager here? will its state be up to date?
          const sketched = transformAstSketchLines({
            ast: structuredClone(machineContext.kclManager.ast),
            selectionRanges,
            transformInfos: transforms,
            memVars: machineContext.kclManager.variables,
            referenceSegName: '',
            wasmInstance,
          })
          if (err(sketched)) return KCL_DEFAULT_LENGTH
          const { valueUsedInTransform } = sketched
          return valueUsedInTransform?.toString() || KCL_DEFAULT_LENGTH
        },
      },
    },
  },
  'Constrain with named value': {
    scopes: [MODE_SKETCHING_COMMAND_SCOPE],
    description: 'Constrain a value by making it a named constant.',
    icon: 'make-variable',
    args: {
      currentValue: {
        description: 'Current value metadata. Never shown to the user.',
        inputType: 'text',
        required: false,
        skip: true,
        hidden: true,
      },
      namedValue: {
        inputType: 'kcl',
        required: true,
        createVariable: 'byDefault',
        variableName(commandBarContext, _machineContext) {
          const { currentValue } = commandBarContext.argumentsToSubmit
          if (
            !currentValue ||
            !(currentValue instanceof Object) ||
            !('variableName' in currentValue) ||
            typeof currentValue.variableName !== 'string'
          ) {
            return 'value'
          }
          return currentValue.variableName
        },
        defaultValue: (commandBarContext) => {
          const { currentValue } = commandBarContext.argumentsToSubmit
          if (
            !currentValue ||
            !(currentValue instanceof Object) ||
            !('valueText' in currentValue) ||
            typeof currentValue.valueText !== 'string'
          ) {
            return KCL_DEFAULT_LENGTH
          }
          return currentValue.valueText
        },
      },
    },
  },
  Appearance: {
    icon: 'extrude',
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods.Appearance
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['Appearance']>(
      'Appearance',
      {
        overrides: {
          objects: {
            ...objectSelection,
            multiple: true,
            hidden: isEditingNodeSelection,
          },
          color: {
            inputType: 'color',
          },
        },
      }
    ),
  },
  Delete: {
    icon: 'trash',
    needsReview: true,
    status: modelingStdLibCommandStatus('Delete'),
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods.Delete
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['Delete']>('Delete', {
      overrides: {
        objects: {
          ...objectSelection,
          multiple: true,
        },
      },
    }),
  },
  Translate: {
    icon: 'move',
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods.Translate
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['Translate']>(
      'Translate',
      {
        overrides: {
          objects: {
            ...objectSelection,
            selectionTypes: [...objectSelection.selectionTypes, 'helix'],
            multiple: true,
            hidden: isEditingNodeSelection,
          },
          x: {
            defaultValue: KCL_DEFAULT_TRANSLATE_X,
            prepopulate: true,
          },
          y: {
            defaultValue: KCL_DEFAULT_TRANSFORM,
          },
          z: {
            defaultValue: KCL_DEFAULT_TRANSFORM,
          },
          xyz: {
            inputType: 'vector3d',
            defaultValue: KCL_DEFAULT_ORIGIN,
          },
        },
      }
    ),
  },
  Rotate: {
    icon: 'rotate',
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods.Rotate
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['Rotate']>('Rotate', {
      overrides: {
        objects: {
          ...objectSelection,
          selectionTypes: [...objectSelection.selectionTypes, 'helix'],
          multiple: true,
          hidden: isEditingNodeSelection,
        },
        roll: {
          defaultValue: KCL_DEFAULT_TRANSFORM,
        },
        pitch: {
          defaultValue: KCL_DEFAULT_TRANSFORM,
        },
        yaw: {
          defaultValue: KCL_DEFAULT_TRANSFORM,
        },
        axis: {
          inputType: 'options',
          defaultValue: KCL_AXIS_Z,
          prepopulate: true,
          options: [
            { name: 'X-axis', value: KCL_AXIS_X },
            { name: 'Y-axis', value: KCL_AXIS_Y },
            { name: 'Z-axis', isCurrent: true, value: KCL_AXIS_Z },
          ],
        },
        angle: {
          defaultValue: KCL_DEFAULT_ROTATE_ANGLE,
          prepopulate: true,
        },
      },
    }),
  },
  Scale: {
    icon: 'scale',
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods.Scale
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['Scale']>('Scale', {
      overrides: {
        objects: {
          ...objectSelection,
          selectionTypes: [...objectSelection.selectionTypes, 'helix'],
          multiple: true,
          hidden: isEditingNodeSelection,
        },
        x: {
          defaultValue: KCL_DEFAULT_SCALE,
        },
        y: {
          defaultValue: KCL_DEFAULT_SCALE,
        },
        z: {
          defaultValue: KCL_DEFAULT_SCALE,
        },
        factor: {
          defaultValue: KCL_DEFAULT_SCALE_FACTOR,
          prepopulate: true,
        },
      },
    }),
  },
  Clone: {
    icon: 'clone',
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods.Clone
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['Clone']>('Clone', {
      overrides: {
        objects: {
          ...objectSelection,
          multiple: false, // only one object can be cloned at this time
          hidden: isEditingNodeSelection,
        },
        variableName: {
          inputType: 'string',
          required: (context) => !isEditingNodeSelection(context),
          hidden: isEditingNodeSelection,
          defaultValue: (
            _: unknown,
            modelingContext?: ModelingMachineContext
          ) => {
            if (!modelingContext) {
              return KCL_DEFAULT_CONSTANT_PREFIXES.CLONE
            }
            return findUniqueName(
              modelingContext.kclManager.ast,
              KCL_DEFAULT_CONSTANT_PREFIXES.CLONE
            )
          },
          validation: async ({ data, machineContext: modelingContext }) => {
            if (!modelingContext) {
              return 'Modeling context not found'
            }
            // Be conservative and error out if there is an item or module with the same name.
            const variableExists =
              modelingContext.kclManager.variables[data] ||
              modelingContext.kclManager.variables['__mod_' + data]
            if (variableExists) {
              return 'This variable name is already in use.'
            }

            return true
          },
        },
      },
    }),
  },
  'Mirror 3D': {
    icon: 'mirror3d',
    displayName: 'Mirror',
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods['Mirror 3D']
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['Mirror 3D']>(
      'Mirror 3D',
      {
        overrides: {
          bodies: {
            ...objectSelection,
            multiple: true,
          },
          across: {
            inputType: 'selection',
            selectionTypes: [
              'plane',
              'cap',
              'wall',
              'edgeCut',
              'enginePrimitiveFace',
              'segment',
              'sweepEdge',
              'edgeCutEdge',
            ],
            clearSelectionFirst: true,
            multiple: false,
          },
        },
      }
    ),
  },
  'Pattern Circular 3D': {
    icon: 'patternCircular3d',
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods['Pattern Circular 3D']
    ),
    args: modelingStdLibCommandArgs<
      ModelingCommandSchema['Pattern Circular 3D']
    >('Pattern Circular 3D', {
      overrides: {
        solids: {
          ...objectSelection,
          multiple: true,
          hidden: isEditingNodeSelection,
        },
        instances: {
          defaultValue: KCL_DEFAULT_INSTANCES,
        },
        axis: {
          inputType: 'options',
          defaultValue: KCL_AXIS_Z,
          options: [
            { name: 'X-axis', value: KCL_AXIS_X },
            { name: 'Y-axis', value: KCL_AXIS_Y },
            { name: 'Z-axis', isCurrent: true, value: KCL_AXIS_Z },
          ],
        },
        center: {
          required: true, // TODO: not true in KCL, we should fix the e2e test to match
          defaultValue: KCL_DEFAULT_ORIGIN,
        },
        arcDegrees: {
          defaultValue: KCL_DEFAULT_DEGREE,
        },
      },
    }),
  },
  'Pattern Linear 3D': {
    icon: 'patternLinear3d',
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods['Pattern Linear 3D']
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['Pattern Linear 3D']>(
      'Pattern Linear 3D',
      {
        overrides: {
          solids: {
            ...objectSelection,
            multiple: true,
            hidden: isEditingNodeSelection,
          },
          instances: {
            defaultValue: KCL_DEFAULT_INSTANCES,
          },
          distance: {
            defaultValue: KCL_DEFAULT_LENGTH,
          },
          axis: {
            inputType: 'options',
            defaultValue: KCL_AXIS_X,
            options: [
              { name: 'X-axis', isCurrent: true, value: KCL_AXIS_X },
              { name: 'Y-axis', value: KCL_AXIS_Y },
              { name: 'Z-axis', value: KCL_AXIS_Z },
            ],
          },
        },
      }
    ),
  },
  'GDT Flatness': {
    displayName: 'GD&T Flatness',
    icon: 'gdtFlatness',
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods['GDT Flatness']
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['GDT Flatness']>(
      'GDT Flatness',
      {
        overrides: {
          faces: {
            inputType: 'selection',
            selectionTypes: ['cap', 'wall', 'edgeCut'],
            multiple: true,
            hidden: isEditingNodeSelection,
          },
          tolerance: gdtToleranceProps,
          ...gdtFrameArgOverrides,
        },
      }
    ),
  },
  'GDT Straightness': {
    displayName: 'GD&T Straightness',
    icon: 'gdtStraightness',
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods['GDT Straightness']
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['GDT Straightness']>(
      'GDT Straightness',
      {
        overrides: {
          objects: {
            inputType: 'selection',
            validation: validateSolidEdgeSelectionArg('objects'),
            selectionTypes: ['cap', 'wall', 'edgeCut', 'segment', 'sweepEdge'],
            multiple: true,
            required: true,
            hidden: isEditingNodeSelection,
          },
          tolerance: gdtToleranceProps,
          ...gdtFrameArgOverrides,
        },
      }
    ),
  },
  'GDT Circularity': {
    displayName: 'GD&T Circularity',
    icon: 'gdtCircularity',
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods['GDT Circularity']
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['GDT Circularity']>(
      'GDT Circularity',
      {
        overrides: {
          objects: {
            inputType: 'selection',
            validation: validateSolidEdgeSelectionArg('objects'),
            selectionTypes: ['cap', 'wall', 'edgeCut', 'segment', 'sweepEdge'],
            multiple: true,
            required: true,
            hidden: isEditingNodeSelection,
          },
          tolerance: gdtToleranceProps,
          ...gdtFrameArgOverrides,
        },
      }
    ),
  },
  'GDT Cylindricity': {
    displayName: 'GD&T Cylindricity',
    icon: 'gdtCylindricity',
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods['GDT Cylindricity']
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['GDT Cylindricity']>(
      'GDT Cylindricity',
      {
        overrides: {
          objects: {
            inputType: 'selection',
            validation: validateSolidEdgeSelectionArg('objects'),
            selectionTypes: ['cap', 'wall', 'edgeCut', 'segment', 'sweepEdge'],
            multiple: true,
            required: true,
            hidden: isEditingNodeSelection,
          },
          tolerance: gdtToleranceProps,
          ...gdtFrameArgOverrides,
        },
      }
    ),
  },
  'GDT Datum': {
    displayName: 'GD&T Datum',
    icon: 'gdtDatum',
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods['GDT Datum']
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['GDT Datum']>(
      'GDT Datum',
      {
        overrides: {
          faces: {
            inputType: 'selection',
            selectionTypes: ['cap', 'wall', 'edgeCut'],
            multiple: false,
            hidden: isEditingNodeSelection,
          },
          name: {
            validation: ({ data }) =>
              validateGdtText({
                data: typeof data === 'string' ? data : data.name,
              }),
            defaultValue: (_, modelingContext) =>
              modelingContext
                ? getNextAvailableDatumName(modelingContext.kclManager.ast)
                : 'A',
          },
          ...gdtFrameDisplayArgOverrides,
        },
      }
    ),
  },
  'GDT Position': {
    displayName: 'GD&T Position',
    icon: 'gdtPosition',
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods['GDT Position']
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['GDT Position']>(
      'GDT Position',
      {
        overrides: {
          objects: {
            inputType: 'selection',
            validation: validateSolidEdgeSelectionArg('objects'),
            selectionTypes: ['cap', 'wall', 'edgeCut', 'segment', 'sweepEdge'],
            multiple: true,
            required: true,
            hidden: isEditingNodeSelection,
          },
          datums: datumsProps,
          tolerance: gdtToleranceProps,
          ...gdtFrameArgOverrides,
        },
      }
    ),
  },
  'GDT Profile': {
    displayName: 'GD&T Profile',
    // Keep a shared description: edge selections create profileLine,
    // while face selections create profileSurface.
    description:
      'Add profile geometric dimensioning & tolerancing annotation to faces or edges.',
    icon: 'gdtProfile',
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods['GDT Profile']
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['GDT Profile']>(
      'GDT Profile',
      {
        overrides: {
          objects: {
            inputType: 'selection',
            validation: validateSolidEdgeSelectionArg('objects'),
            selectionTypes: ['cap', 'wall', 'edgeCut', 'segment', 'sweepEdge'],
            multiple: true,
            required: true,
            hidden: isEditingNodeSelection,
          },
          datums: datumsProps,
          tolerance: gdtToleranceProps,
          ...gdtFrameArgOverrides,
        },
      }
    ),
  },
  'GDT Distance': {
    displayName: 'GD&T Distance',
    icon: 'dimension',
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods['GDT Distance']
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['GDT Distance']>(
      'GDT Distance',
      {
        overrides: {
          objects: {
            inputType: 'selection',
            validation: validateSolidEdgeSelectionArg('objects'),
            selectionTypes: [
              'cap',
              'wall',
              'edgeCut',
              'segment',
              'sweepEdge',
              'enginePrimitiveEdge',
            ],
            multiple: true,
            required: true,
            hidden: isEditingNodeSelection,
          },
          tolerance: {
            ...gdtToleranceProps,
            required: false,
            defaultValue: undefined,
          },
          ...gdtFrameArgOverrides,
          framePosition: { defaultValue: undefined },
          framePlane: {
            ...gdtFrameDisplayArgOverrides.framePlane,
            defaultValue: undefined,
          },
        },
      }
    ),
  },
  'GDT Perpendicularity': {
    displayName: 'GD&T Perpendicularity',
    icon: 'perpendicular',
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods['GDT Perpendicularity']
    ),
    args: modelingStdLibCommandArgs<
      ModelingCommandSchema['GDT Perpendicularity']
    >('GDT Perpendicularity', {
      overrides: {
        objects: {
          inputType: 'selection',
          validation: validateSolidEdgeSelectionArg('objects'),
          selectionTypes: ['cap', 'wall', 'edgeCut', 'segment', 'sweepEdge'],
          multiple: true,
          required: true,
          hidden: isEditingNodeSelection,
        },
        datums: datumsProps,
        tolerance: gdtToleranceProps,
        ...gdtFrameArgOverrides,
      },
    }),
  },
  'GDT Angularity': {
    displayName: 'GD&T Angularity',
    icon: 'angle',
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods['GDT Angularity']
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['GDT Angularity']>(
      'GDT Angularity',
      {
        overrides: {
          objects: {
            inputType: 'selection',
            validation: validateSolidEdgeSelectionArg('objects'),
            selectionTypes: ['cap', 'wall', 'edgeCut', 'segment', 'sweepEdge'],
            multiple: true,
            required: true,
            hidden: isEditingNodeSelection,
          },
          datums: datumsProps,
          tolerance: gdtToleranceProps,
          ...gdtFrameArgOverrides,
        },
      }
    ),
  },
  'GDT Concentricity': {
    displayName: 'GD&T Concentricity',
    icon: 'gdtConcentricity',
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods['GDT Concentricity']
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['GDT Concentricity']>(
      'GDT Concentricity',
      {
        overrides: {
          objects: {
            inputType: 'selection',
            validation: validateSolidEdgeSelectionArg('objects'),
            selectionTypes: ['cap', 'wall', 'edgeCut', 'segment', 'sweepEdge'],
            multiple: true,
            required: true,
            hidden: isEditingNodeSelection,
          },
          datums: {
            ...datumsProps,
            required: true,
          },
          tolerance: gdtToleranceProps,
          ...gdtFrameArgOverrides,
        },
      }
    ),
  },
  'GDT Symmetry': {
    displayName: 'GD&T Symmetry',
    icon: 'gdtSymmetry',
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods['GDT Symmetry']
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['GDT Symmetry']>(
      'GDT Symmetry',
      {
        overrides: {
          objects: {
            inputType: 'selection',
            validation: validateSolidEdgeSelectionArg('objects'),
            selectionTypes: ['cap', 'wall', 'edgeCut', 'segment', 'sweepEdge'],
            multiple: true,
            required: true,
            hidden: isEditingNodeSelection,
          },
          datums: {
            ...datumsProps,
            required: true,
          },
          tolerance: gdtToleranceProps,
          ...gdtFrameArgOverrides,
        },
      }
    ),
  },
  'GDT Runout': {
    displayName: 'GD&T Runout',
    icon: 'gdtRunout',
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods['GDT Runout']
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['GDT Runout']>(
      'GDT Runout',
      {
        overrides: {
          objects: {
            inputType: 'selection',
            validation: validateSolidEdgeSelectionArg('objects'),
            selectionTypes: ['cap', 'wall', 'edgeCut', 'segment', 'sweepEdge'],
            multiple: true,
            required: true,
            hidden: isEditingNodeSelection,
          },
          datums: {
            ...datumsProps,
            required: true,
          },
          tolerance: gdtToleranceProps,
          ...gdtFrameArgOverrides,
        },
      }
    ),
  },
  'GDT Parallelism': {
    displayName: 'GD&T Parallelism',
    icon: 'parallel',
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods['GDT Parallelism']
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['GDT Parallelism']>(
      'GDT Parallelism',
      {
        overrides: {
          objects: {
            inputType: 'selection',
            validation: validateSolidEdgeSelectionArg('objects'),
            selectionTypes: ['cap', 'wall', 'edgeCut', 'segment', 'sweepEdge'],
            multiple: true,
            required: true,
            hidden: isEditingNodeSelection,
          },
          datums: datumsProps,
          tolerance: gdtToleranceProps,
          ...gdtFrameArgOverrides,
        },
      }
    ),
  },
  'GDT Annotation': {
    displayName: 'GD&T Annotation',
    icon: 'text',
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods['GDT Annotation']
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['GDT Annotation']>(
      'GDT Annotation',
      {
        overrides: {
          objects: {
            inputType: 'selection',
            validation: validateSolidEdgeSelectionArg('objects'),
            selectionTypes: ['cap', 'wall', 'edgeCut', 'segment', 'sweepEdge'],
            multiple: true,
            required: true,
            hidden: isEditingNodeSelection,
          },
          annotation: {
            inputType: 'text',
            validation: ({ data }) =>
              validateGdtText({
                data: typeof data === 'string' ? data : data.annotation,
              }),
            defaultValue: 'BREAK ALL SHARP EDGES',
          },
          ...gdtFrameDisplayArgOverrides,
        },
      }
    ),
  },
  'GDT Note': {
    displayName: 'GD&T Note',
    icon: 'note',
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods['GDT Note']
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['GDT Note']>(
      'GDT Note',
      {
        overrides: {
          note: {
            inputType: 'text',
            validation: ({ data }) =>
              validateGdtText({
                data: typeof data === 'string' ? data : data.note,
              }),
            defaultValue: 'Note:',
          },
          framePosition: gdtFrameDisplayArgOverrides.framePosition,
          framePlane: gdtFrameDisplayArgOverrides.framePlane,
          fontSize: gdtFrameDisplayArgOverrides.fontSize,
        },
      }
    ),
  },
  'Planar Surface': {
    description:
      'Fill sketch regions or a closed loop of body edges with surfaces.',
    icon: 'planarSurface',
    status: modelingStdLibCommandStatus('Planar Surface'),
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods['Planar Surface']
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['Planar Surface']>(
      'Planar Surface',
      {
        overrides: {
          curves: {
            inputType: 'selection',
            displayName: 'Profiles',
            description:
              'Select sketch regions, or a closed loop of coplanar body edges.',
            selectionTypes: [
              'segment',
              'sweepEdge',
              'pathRegion',
              'engineRegion',
            ],
            selectionFilter: ['edge', 'region'],
            multiple: true,
          },
        },
      }
    ),
  },
  'Flip Surface': {
    icon: 'flipSurface',
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods['Flip Surface']
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['Flip Surface']>(
      'Flip Surface',
      {
        overrides: {
          surface: {
            ...objectSelection,
            multiple: true,
          },
        },
      }
    ),
  },
  'Join Surfaces': {
    icon: 'joinSurfaces',
    needsReview: true,
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods['Join Surfaces']
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['Join Surfaces']>(
      'Join Surfaces',
      {
        overrides: {
          selection: {
            ...objectSelection,
            multiple: true,
          },
        },
      }
    ),
  },
  'Delete Face': {
    icon: 'deleteFace',
    needsReview: true,
    status: 'experimental',
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods['Delete Face']
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['Delete Face']>(
      'Delete Face',
      {
        overrides: {
          faces: {
            inputType: 'selection',
            selectionTypes: [
              'cap',
              'wall',
              'edgeCut',
              'primitiveFace',
              'enginePrimitiveFace',
            ],
            multiple: true,
            required: true,
          },
        },
      }
    ),
  },
  Blend: {
    icon: 'blend',
    needsReview: true,
    status: 'experimental',
    reviewValidation: createModelingCodemodReviewValidation(
      modelingCommandCodemods.Blend
    ),
    args: modelingStdLibCommandArgs<ModelingCommandSchema['Blend']>('Blend', {
      overrides: {
        edges: {
          inputType: 'selection',
          selectionTypes: [
            'segment',
            'sweepEdge',
            'primitiveEdge',
            'enginePrimitiveEdge',
          ],
          multiple: true,
          description: 'Only straight edges are supported now.',
        },
      },
    }),
  },
}

// TODO: update modelingMachineCommandConfig with satisfies?

/** Both machine hosts apply the same machine-API visibility policy. */
export function modelingCommandsForMachineApi(enabled: boolean) {
  if (enabled) return modelingMachineCommandConfig
  const { Make: _make, ...commands } = modelingMachineCommandConfig
  return commands
}
