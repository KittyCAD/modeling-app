import { getEngineTopologyFallbackNormalized } from '@src/lib/primitiveBodySelection'
import type { Node } from '@rust/kcl-lib/bindings/Node'
import { validateSolidEdgeSelections } from '@src/lang/modifyAst/validateSolidEdgeSelections'
import type { Selections } from '@src/machines/modelingSharedTypes'

import {
  addIntersect,
  addSplit,
  addSubtract,
  addUnion,
} from '@src/lang/modifyAst/boolean'
import { addBlend, addChamfer, addFillet } from '@src/lang/modifyAst/edges'
import {
  addDeleteFace,
  addHole,
  addOffsetPlane,
  addShell,
} from '@src/lang/modifyAst/faces'
import {
  addAngularityGdt,
  addAnnotationGdt,
  addCircularityGdt,
  addConcentricityGdt,
  addCylindricityGdt,
  addDatumGdt,
  addDistanceGdt,
  addDistanceGdtDefaults,
  addFlatnessGdt,
  addNoteGdt,
  addParallelismGdt,
  addPerpendicularityGdt,
  addPositionGdt,
  addProfileGdt,
  addRunoutGdt,
  addStraightnessGdt,
  addSymmetryGdt,
} from '@src/lang/modifyAst/gdt'
import {
  addHelicalGear,
  addHerringboneGear,
  addRingGear,
  addSpurGear,
} from '@src/lang/modifyAst/gears'
import { addHelix } from '@src/lang/modifyAst/geometry'
import {
  defineModelingCodemod,
  type ModelingCodemod,
  type ModelingCodemodResult,
} from '@src/lang/modifyAst/modelingCodemodDefinition'
import { addNamedView } from '@src/lang/modifyAst/namedViews'
import {
  addPatternCircular3D,
  addPatternLinear3D,
} from '@src/lang/modifyAst/pattern3D'
import { addFlipSurface, addJoinSurfaces } from '@src/lang/modifyAst/surfaces'
import {
  addExtrude,
  addLoft,
  addRevolve,
  addSweep,
} from '@src/lang/modifyAst/sweeps'
import {
  addAppearance,
  addClone,
  addDelete,
  addMirror3D,
  addRotate,
  addScale,
  addTranslate,
} from '@src/lang/modifyAst/transforms'
import type {
  ArtifactGraph,
  PathToNode,
  Program,
  VariableMap,
} from '@src/lang/wasm'
import {
  type ModelingStdLibCommandName,
  modelingStdLibCommandUsesExperimentalFeatures,
} from '@src/lib/commandBarConfigs/modelingCommandStdLib'
import type { StdLibModelingCommandSchema } from '@src/lib/commandBarConfigs/modelingCommandStdLibTypes'
import {
  withDefaultGdtFrameDefaults,
  getDistanceFrameDefaults,
  queryDistanceEdgeReferences,
} from '@src/lib/gdtFramePosition'
import { isErr } from '@src/lib/trap'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'

type CommandArgsByName = {
  [CommandName in keyof StdLibModelingCommandSchema]: StdLibModelingCommandSchema[CommandName] & {
    nodeToEdit?: PathToNode
  }
}

type CommandName = keyof CommandArgsByName & ModelingStdLibCommandName

type CommandCodemod<Name extends CommandName> = ModelingCodemod<
  CommandArgsByName[Name]
>

type CommandCodemods = Partial<{
  [Name in CommandName]: CommandCodemod<Name>
}>

type AddFunctionArgs<
  Name extends CommandName,
  ExtraContext extends object = object,
> = CommandArgsByName[Name] &
  ExtraContext & {
    ast: Node<Program>
    wasmInstance: ModuleType
  }

type AddFunction<
  Name extends CommandName,
  ExtraContext extends object = object,
> = (args: AddFunctionArgs<Name, ExtraContext>) => ModelingCodemodResult

type AddFunctionInput<Add extends (...args: never[]) => unknown> =
  Parameters<Add>[0]

// The following two `MissingCommandArgs` and `CompleteAddFunction` are the actual guard.
// Taking this for instance as a mini-Extrude example case.
//`
// type Expected = {
//   length: KclCommandValue
//   draftAngle?: KclCommandValue
// }
// ```
// Below we inspect the parameters explicitly:
// - `NoInfer` prevents this comparison from contributing to inference of `Add`.
// - `nodeToEdit` is excluded as it's specific command-bar plumbing for edits
// For an incomplete addExtrude input type, missing `draftAngle`,
// it would produce `'draftAngle'`.
type MissingCommandArgs<
  Name extends CommandName,
  Add extends (...args: never[]) => unknown,
> = Exclude<
  keyof CommandArgsByName[Name],
  keyof AddFunctionInput<NoInfer<Add>> | 'nodeToEdit'
>

// Then we require a `never` property for each missing argument.
// For our example, it would result in `typeof addExtrude & { draftAngle: never }`,
// so tsc fails because addExtrude has no required `draftAngle` property.
type CompleteAddFunction<
  Name extends CommandName,
  Add extends (...args: never[]) => unknown,
> = Add & Record<MissingCommandArgs<Name, Add>, never>

type CommandCodemodOptions<Name extends CommandName> = Omit<
  CommandCodemod<Name>,
  'enableExperimentalFeatures' | 'run'
>

const withStdLibExperimentalFeatures = <Name extends CommandName>(
  commandName: Name,
  options?: CommandCodemodOptions<Name>
): Omit<CommandCodemod<Name>, 'run'> => ({
  ...options,
  enableExperimentalFeatures: (args) =>
    modelingStdLibCommandUsesExperimentalFeatures(commandName, args),
})

const addCodemodArgs = <
  Name extends CommandName,
  ExtraContext extends object = object,
>(
  args: CommandArgsByName[Name],
  context: ExtraContext & {
    ast: Node<Program>
    wasmInstance: ModuleType
  }
): AddFunctionArgs<Name, ExtraContext> => ({
  ...args,
  ...context,
})

const withAst = <Name extends CommandName, Add extends AddFunction<Name>>(
  commandName: Name,
  add: CompleteAddFunction<Name, Add>,
  options?: CommandCodemodOptions<Name>
) =>
  defineModelingCodemod<CommandArgsByName[Name]>({
    ...withStdLibExperimentalFeatures(commandName, options),
    run: ({ args, ast, wasmInstance }) =>
      add({
        ...args,
        ast,
        wasmInstance,
      }),
  })

const withArtifactGraph = <
  Name extends CommandName,
  Add extends AddFunction<Name, { artifactGraph: ArtifactGraph }>,
>(
  commandName: Name,
  add: CompleteAddFunction<Name, Add>,
  options?: CommandCodemodOptions<Name>
) => {
  /** Both command hosts use the same transform; only the legacy adapter reads `KclManager`. */
  const transform = ({
    args,
    ast,
    artifactGraph,
    wasmInstance,
  }: {
    args: CommandArgsByName[Name]
    ast: Node<Program>
    artifactGraph: ArtifactGraph
    wasmInstance: ModuleType
  }) => add(addCodemodArgs(args, { ast, artifactGraph, wasmInstance }))
  return {
    ...defineModelingCodemod<CommandArgsByName[Name]>({
      ...withStdLibExperimentalFeatures(commandName, options),
      run: ({ args, ast, kclManager, wasmInstance }) =>
        transform({
          args,
          ast,
          artifactGraph: kclManager.artifactGraph,
          wasmInstance,
        }),
    }),
    transform,
  }
}

// A sketch segment does not identify which solid edge the user intends.
const withSolidEdgeSelections = <
  Args extends {
    selection?: Selections
    objects?: Selections
    nodeToEdit?: PathToNode
  },
>(
  codemod: ModelingCodemod<Args>,
  selectionKey: 'selection' | 'objects' = 'selection'
): ModelingCodemod<Args> => ({
  ...codemod,
  run: (context) => {
    const selections = context.args[selectionKey]
    if (selections && !context.args.nodeToEdit) {
      const error = validateSolidEdgeSelections(
        selections,
        context.kclManager.artifactGraph
      )
      if (error) return error
    }
    return codemod.run(context)
  },
})

const withArtifactGraphAndVariables = <
  Name extends CommandName,
  Add extends AddFunction<
    Name,
    { artifactGraph: ArtifactGraph; variables: VariableMap }
  >,
>(
  commandName: Name,
  add: CompleteAddFunction<Name, Add>,
  options?: CommandCodemodOptions<Name>
) =>
  defineModelingCodemod<CommandArgsByName[Name]>({
    ...withStdLibExperimentalFeatures(commandName, options),
    run: ({ args, ast, kclManager, wasmInstance }) =>
      add(
        addCodemodArgs(args, {
          ast,
          artifactGraph: kclManager.artifactGraph,
          variables: kclManager.variables,
          wasmInstance,
        })
      ),
  })

type GdtCommandData = Parameters<typeof withDefaultGdtFrameDefaults>[0]['data']

const withGdtDefaults = <
  Name extends CommandName,
  Add extends AddFunction<Name, { artifactGraph: ArtifactGraph }>,
>(
  commandName: Name,
  add: CompleteAddFunction<Name, Add>,
  options?: CommandCodemodOptions<Name>
) =>
  defineModelingCodemod<CommandArgsByName[Name]>({
    ...withStdLibExperimentalFeatures(commandName, options),
    run: async ({ args, ast, kclManager, wasmInstance }) => {
      const data = await withDefaultGdtFrameDefaults({
        data: args as GdtCommandData,
        engineCommandManager: kclManager.engineCommandManager,
        ast,
        sourceCode: kclManager.code,
        outputUnit: kclManager.fileSettings.defaultLengthUnit,
        wasmInstance,
      })

      return add(
        addCodemodArgs(data as CommandArgsByName[Name], {
          ast,
          artifactGraph: kclManager.artifactGraph,
          wasmInstance,
        })
      )
    },
  })

const distanceCodemod = defineModelingCodemod<
  CommandArgsByName['GDT Distance']
>({
  ...withStdLibExperimentalFeatures('GDT Distance'),
  run: async ({ args, ast, kclManager, wasmInstance }) => {
    const { artifactGraph, engineCommandManager } = kclManager
    const context = { ast, artifactGraph, wasmInstance }
    if (args.nodeToEdit) return addDistanceGdt({ ...args, ...context })

    const edgeReferences = await queryDistanceEdgeReferences(
      args.objects,
      engineCommandManager
    )
    const result = addDistanceGdt({ ...args, ...context, edgeReferences })
    if (isErr(result)) return result

    const defaults = await getDistanceFrameDefaults({
      data: args,
      measurements: result.annotations.map(({ measurement }) => measurement),
      engineCommandManager,
      artifactGraph,
      ast,
      sourceCode: kclManager.code,
      outputUnit: kclManager.fileSettings.defaultLengthUnit,
      wasmInstance,
      rustContext: kclManager.rustContext,
    })
    if (isErr(defaults)) return defaults
    return addDistanceGdtDefaults(
      result,
      {
        frames: defaults.frames,
        fontSize: args.fontSize === undefined ? defaults.fontSize : undefined,
      },
      wasmInstance
    )
  },
})

const filletWithArtifactGraph = withArtifactGraph('Fillet', addFillet)
const filletWithLiveEdgeLookup: ModelingCodemod<CommandArgsByName['Fillet']> = {
  ...filletWithArtifactGraph,
  async run(context) {
    const { args, ast, kclManager, wasmInstance } = context
    const [selected] = args.selection.graphSelections
    const reference = selected?.entityRef
    const pickedEdgeId = selected?.engineEntityId
    if (
      args.nodeToEdit ||
      args.selection.graphSelections.length !== 1 ||
      args.selection.otherSelections.length !== 0 ||
      reference?.type !== 'edge' ||
      reference.side_faces.length !== 2 ||
      !pickedEdgeId
    ) {
      return filletWithArtifactGraph.run(context)
    }

    const topology = getEngineTopologyFallbackNormalized(selected)
    const owner = topology?.geometryOwnerId ?? topology?.parentId
    const renderer = kclManager.sceneInfra?.localRenderer
    const [left, right] = reference.side_faces
    const query = { sideFaces: [[left], [right]] } as const
    const edges = owner
      ? renderer?.edgeCandidates(owner, query)?.edges
      : undefined
    if (!topology || !owner || !edges?.some(({ id }) => id === pickedEdgeId)) {
      return filletWithArtifactGraph.run(context)
    }
    const code = kclManager.code
    const session = kclManager.engineCommandManager.engineSessionId
    const runtimeEdge = await kclManager.rustContext.runtimeFilletEdge(
      kclManager.ast,
      owner,
      reference.side_faces
    )
    const currentEdges = renderer?.edgeCandidates(owner, query)?.edges
    if (
      kclManager.code !== code ||
      kclManager.engineCommandManager.engineSessionId !== session ||
      kclManager.sceneInfra.localRenderer !== renderer ||
      currentEdges?.length !== edges.length ||
      !currentEdges.some(({ id }) => id === pickedEdgeId)
    ) {
      return new Error(
        'The scene changed while resolving this edge. Select it again.'
      )
    }
    if (!runtimeEdge) {
      return edges.length === 1
        ? filletWithArtifactGraph.run(context)
        : new Error(
            'Could not identify the solid for this edge. Select it again.'
          )
    }
    const [body, wallTags] = runtimeEdge
    const sideFaces = edges.length === 1 ? wallTags : null
    const index = topology.primitiveIndex
    if (!sideFaces && (!Number.isSafeInteger(index) || index < 0)) {
      return new Error(
        'The picked edge index is unavailable. Select the edge again.'
      )
    }
    return addFillet({
      ...args,
      ast,
      artifactGraph: kclManager.artifactGraph,
      runtimeEdge: sideFaces ? { body, sideFaces } : { body, index },
      wasmInstance,
    })
  },
}

export const modelingCommandCodemods = {
  'Named View': withArtifactGraph('Named View', addNamedView, {
    focusPath: false,
  }),
  Extrude: withArtifactGraph('Extrude', addExtrude),
  Sweep: withArtifactGraph('Sweep', addSweep),
  Loft: withArtifactGraph('Loft', addLoft),
  Revolve: withArtifactGraph('Revolve', addRevolve),
  Shell: withArtifactGraph('Shell', addShell),
  Hole: withArtifactGraph('Hole', addHole),
  'Boolean Subtract': withArtifactGraph('Boolean Subtract', addSubtract),
  'Boolean Union': withArtifactGraph('Boolean Union', addUnion),
  'Boolean Intersect': withArtifactGraph('Boolean Intersect', addIntersect),
  'Boolean Split': withArtifactGraph('Boolean Split', addSplit),
  'Offset plane': withArtifactGraphAndVariables('Offset plane', addOffsetPlane),
  Helix: withArtifactGraph('Helix', addHelix),
  'Helical Gear': withAst('Helical Gear', addHelicalGear),
  'Herringbone Gear': withAst('Herringbone Gear', addHerringboneGear),
  'Spur Gear': withAst('Spur Gear', addSpurGear),
  'Ring Gear': withAst('Ring Gear', addRingGear),
  Fillet: withSolidEdgeSelections(filletWithLiveEdgeLookup),
  Chamfer: withSolidEdgeSelections(withArtifactGraph('Chamfer', addChamfer)),
  Appearance: withArtifactGraph('Appearance', addAppearance),
  Delete: withArtifactGraph('Delete', addDelete, {
    focusPath: false,
  }),
  Translate: withArtifactGraph('Translate', addTranslate),
  Rotate: withArtifactGraph('Rotate', addRotate),
  Scale: withArtifactGraph('Scale', addScale),
  Clone: withArtifactGraph('Clone', addClone),
  'Mirror 3D': withArtifactGraphAndVariables('Mirror 3D', addMirror3D),
  'Pattern Circular 3D': withArtifactGraph(
    'Pattern Circular 3D',
    addPatternCircular3D
  ),
  'Pattern Linear 3D': withArtifactGraph(
    'Pattern Linear 3D',
    addPatternLinear3D
  ),
  'GDT Flatness': withGdtDefaults('GDT Flatness', addFlatnessGdt),
  'GDT Straightness': withSolidEdgeSelections(
    withGdtDefaults('GDT Straightness', addStraightnessGdt),
    'objects'
  ),
  'GDT Circularity': withSolidEdgeSelections(
    withGdtDefaults('GDT Circularity', addCircularityGdt),
    'objects'
  ),
  'GDT Cylindricity': withSolidEdgeSelections(
    withGdtDefaults('GDT Cylindricity', addCylindricityGdt),
    'objects'
  ),
  'GDT Position': withSolidEdgeSelections(
    withGdtDefaults('GDT Position', addPositionGdt),
    'objects'
  ),
  'GDT Profile': withSolidEdgeSelections(
    withGdtDefaults('GDT Profile', addProfileGdt),
    'objects'
  ),
  'GDT Distance': withSolidEdgeSelections(distanceCodemod, 'objects'),
  'GDT Perpendicularity': withSolidEdgeSelections(
    withGdtDefaults('GDT Perpendicularity', addPerpendicularityGdt),
    'objects'
  ),
  'GDT Angularity': withSolidEdgeSelections(
    withGdtDefaults('GDT Angularity', addAngularityGdt),
    'objects'
  ),
  'GDT Concentricity': withSolidEdgeSelections(
    withGdtDefaults('GDT Concentricity', addConcentricityGdt),
    'objects'
  ),
  'GDT Symmetry': withSolidEdgeSelections(
    withGdtDefaults('GDT Symmetry', addSymmetryGdt),
    'objects'
  ),
  'GDT Runout': withSolidEdgeSelections(
    withGdtDefaults('GDT Runout', addRunoutGdt),
    'objects'
  ),
  'GDT Parallelism': withSolidEdgeSelections(
    withGdtDefaults('GDT Parallelism', addParallelismGdt),
    'objects'
  ),
  'GDT Annotation': withSolidEdgeSelections(
    withGdtDefaults('GDT Annotation', addAnnotationGdt),
    'objects'
  ),
  'GDT Note': withAst('GDT Note', addNoteGdt),
  'GDT Datum': withGdtDefaults('GDT Datum', addDatumGdt),
  'Flip Surface': withArtifactGraph('Flip Surface', addFlipSurface),
  'Join Surfaces': withArtifactGraph('Join Surfaces', addJoinSurfaces),
  'Delete Face': withArtifactGraph('Delete Face', addDeleteFace),
  Blend: withArtifactGraph('Blend', addBlend),
} satisfies CommandCodemods
