import { getEngineTopologyFallbackNormalized } from '@src/lib/primitiveBodySelection'
import type { Node } from '@rust/kcl-lib/bindings/Node'
import type { EngineCommand } from '@src/lang/std/artifactGraph'
import type { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import {
  adjacentFaceIds,
  edgeEndpointFaceIds,
  matchNativeEdgeCandidates,
  type EdgeCandidateQuery,
} from '@src/clientSideScene/localRenderer/edgeCandidates'
import type { LocalRenderer } from '@src/clientSideScene/localRenderer/LocalRenderer'
import {
  createArrayExpression,
  createCallExpressionStdLibKw,
  createLabeledArg,
  createLiteral,
  createLocalName,
  createMemberExpression,
} from '@src/lang/create'
import { validateSolidEdgeSelections } from '@src/lang/modifyAst/validateSolidEdgeSelections'
import type { Selection, Selections } from '@src/machines/modelingSharedTypes'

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
  type GdtQueryTarget,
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
  Expr,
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
import { isEnginePrimitiveSelection } from '@src/lib/selections'
import { isArray } from '@src/lib/utils'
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
    const queryTargets = await resolveGdtQueryTargets(
      { kclManager, wasmInstance },
      args.objects
    )
    if (isErr(queryTargets)) return queryTargets
    const result = addDistanceGdt({
      ...args,
      ...context,
      edgeReferences,
      queryTargets,
    })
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

async function resolveEngineEdgeCandidates(
  engine: ConnectionManager,
  owner: string,
  { sideFaces, endFaces }: EdgeCandidateQuery,
  near?: { x: number; y: number; z: number }
): Promise<readonly string[] | undefined> {
  try {
    // The local experimental API is ahead of the app's generated TypeScript SDK.
    const input = {
      object_id: owner,
      side_faces: sideFaces,
      end_faces: endFaces,
    }
    const command = {
      type: 'modeling_cmd_req',
      cmd_id: crypto.randomUUID(),
      cmd: near
        ? {
            ...input,
            type: 'solid3d_resolve_edge_selection',
            selection: { type: 'edge_near', point: near, tolerance: 1e-5 },
          }
        : { ...input, type: 'solid3d_resolve_edges' },
    }
    const reply = await engine.sendSceneCommand(
      command as unknown as EngineCommand
    )
    const response = isArray(reply) ? reply[0] : reply
    if (
      !response ||
      !('resp' in response) ||
      response.resp.type !== 'modeling'
    ) {
      return
    }
    const result = response.resp.data.modeling_response as {
      type: string
      data?: { edge_ids?: unknown }
    }
    const ids = result.data?.edge_ids
    if (
      result.type === command.cmd.type &&
      isArray(ids) &&
      ids.every((id): id is string => typeof id === 'string') &&
      new Set(ids).size === ids.length
    ) {
      return ids
    }
  } catch {
    // The caller decides whether selection can safely fall back.
    return
  }
}

async function buildExperimentalEdgeQuery({
  renderer,
  topology,
  engine,
  owner,
  pickedEdgeId,
  body,
  groups: [left, right, ...stops],
  wasmInstance,
}: {
  renderer: LocalRenderer
  topology: ReturnType<LocalRenderer['edgeSelectionTopology']>
  engine: ConnectionManager
  owner: string
  pickedEdgeId: string
  body: Expr
  groups: ([Expr, string[]] | null)[]
  wasmInstance: ModuleType
}) {
  if (!left || !right) {
    return
  }
  const sideFaces = [left[1], right[1]] as const
  const ends: [Expr, string[]][] = []
  let ids: readonly string[] | undefined
  if (topology) {
    const { body } = topology
    let matches = matchNativeEdgeCandidates(body, { sideFaces })?.edges
    if (matches?.some(({ id }) => id === pickedEdgeId)) {
      for (const stop of stops) {
        if (matches.length === 1) {
          break
        }
        if (!stop) {
          continue
        }
        const endFaces = [...ends, stop].map(([, ids]) => ids)
        const narrowed = matchNativeEdgeCandidates(body, {
          sideFaces,
          endFaces,
        })
        if (
          narrowed &&
          narrowed.edges.length < matches.length &&
          narrowed.edges.some(({ id }) => id === pickedEdgeId)
        ) {
          matches = narrowed.edges
          ends.push(stop)
        }
      }
      if (topology.hasNativeOrder) {
        ids = matches.map(({ id }) => id)
      }
    } else if (topology.hasNativeOrder && matches) {
      return
    }
  }

  const faceQuery = { sideFaces, endFaces: ends.map(([, ids]) => ids) }
  ids ??= await resolveEngineEdgeCandidates(engine, owner, faceQuery)
  if (!ids?.includes(pickedEdgeId)) {
    return
  }

  const args = [
    createLabeledArg('sideFaces', createArrayExpression([left[0], right[0]])),
  ]
  if (ends.length) {
    args.push(
      createLabeledArg(
        'endFaces',
        createArrayExpression(ends.map(([expr]) => expr))
      )
    )
  }
  if (ids.length > 1) {
    const point = renderer.edgeInteriorPoint(pickedEdgeId)
    if (!point) {
      return new Error('Could not locate the clicked edge in the loaded model.')
    }
    // Verify exactly the point that will be written in KCL.
    const decimals = 6
    const x = Number(point.x.toFixed(decimals))
    const y = Number(point.y.toFixed(decimals))
    const z = Number(point.z.toFixed(decimals))
    const match = await resolveEngineEdgeCandidates(engine, owner, faceQuery, {
      x,
      y,
      z,
    })
    if (match?.length !== 1 || match[0] !== pickedEdgeId) {
      return new Error('Could not save a unique reference to the clicked edge.')
    }
    args.push(
      createLabeledArg(
        'near',
        createArrayExpression(
          [x, y, z].map((value) =>
            createLiteral(value, wasmInstance, 'Mm', decimals)
          )
        )
      )
    )
  }
  args.push(createLabeledArg('expectCount', createLiteral(1, wasmInstance)))
  return createCallExpressionStdLibKw('edgesOf', structuredClone(body), args)
}

async function resolveExperimentalPickedEdge(
  {
    kclManager,
    wasmInstance,
  }: Pick<
    Parameters<ModelingCodemod<CommandArgsByName['Fillet']>['run']>[0],
    'kclManager' | 'wasmInstance'
  >,
  selection: Selections,
  allowEdgeIndex = false
) {
  const [picked] = selection.graphSelections
  const reference = picked?.entityRef
  const pickedEdgeId = picked?.engineEntityId
  if (
    kclManager.fileSettings.experimentalFeatures?.type !== 'Allow' ||
    selection.graphSelections.length !== 1 ||
    selection.otherSelections.length !== 0 ||
    reference?.type !== 'edge' ||
    reference.side_faces.length !== 2 ||
    !pickedEdgeId
  )
    return

  const fallback = getEngineTopologyFallbackNormalized(picked)
  const owner = fallback?.geometryOwnerId ?? fallback?.parentId
  const renderer = kclManager.sceneInfra?.localRenderer
  if (!owner || !renderer) return

  const topology = renderer.edgeSelectionTopology(owner)
  const code = kclManager.code
  const session = kclManager.engineCommandManager.engineSessionId
  const generation = kclManager.engineSceneGenerationSignal.peek()
  const sceneChanged = () =>
    kclManager.code !== code ||
    kclManager.engineCommandManager.engineSessionId !== session ||
    kclManager.engineSceneGenerationSignal.peek() !== generation ||
    kclManager.sceneInfra?.localRenderer !== renderer ||
    !renderer.isLoadedSceneCurrent()

  const possibleStops = new Set([
    ...(reference.end_faces ?? []),
    ...(topology ? edgeEndpointFaceIds(topology.body, pickedEdgeId) : []),
  ])
  const faceQueries = await kclManager.rustContext.runtimeFilletFaceQueries(
    kclManager.ast,
    owner,
    [...reference.side_faces, ...possibleStops]
  )
  if (sceneChanged()) {
    return new Error(
      'The scene changed while resolving this edge. Select it again.'
    )
  }
  if (faceQueries) {
    const [body, groups] = faceQueries
    const query = await buildExperimentalEdgeQuery({
      renderer,
      topology,
      engine: kclManager.engineCommandManager,
      owner,
      pickedEdgeId,
      body,
      groups,
      wasmInstance,
    })
    if (sceneChanged()) {
      return new Error(
        'The scene changed while resolving this edge. Select it again.'
      )
    }
    if (isErr(query)) return query
    if (query) return { body, query }
  }

  if (!allowEdgeIndex || !fallback) return
  const [left, right] = reference.side_faces
  const candidates = renderer.edgeCandidates(owner, {
    sideFaces: [[left], [right]],
  })
  const nativeIndex =
    candidates?.order === 'native'
      ? candidates.edges.find(({ id }) => id === pickedEdgeId)?.primitiveIndex
      : undefined
  const index = nativeIndex ?? fallback.primitiveIndex
  if (!Number.isInteger(index) || index < 0 || index > 0xffffffff) return
  if (nativeIndex === undefined) {
    const reply = await kclManager.engineCommandManager.sendSceneCommand({
      type: 'modeling_cmd_req',
      cmd_id: crypto.randomUUID(),
      cmd: {
        type: 'solid3d_get_edge_uuid',
        object_id: owner,
        edge_index: index,
      },
    })
    if (sceneChanged()) {
      return new Error(
        'The scene changed while resolving this edge. Select it again.'
      )
    }
    const response = isArray(reply) ? reply[0] : reply
    const result =
      response && 'resp' in response && response.resp.type === 'modeling'
        ? response.resp.data.modeling_response
        : undefined
    if (
      result?.type !== 'solid3d_get_edge_uuid' ||
      result.data.edge_id !== pickedEdgeId
    ) {
      return
    }
  }
  const runtimeEdge = await kclManager.rustContext.runtimeFilletEdge(
    kclManager.ast,
    owner,
    reference.side_faces
  )
  if (sceneChanged()) {
    return new Error(
      'The scene changed while resolving this edge. Select it again.'
    )
  }
  if (!runtimeEdge) return
  const [body] = runtimeEdge
  const edge = createCallExpressionStdLibKw('edgeId', structuredClone(body), [
    createLabeledArg('index', createLiteral(index, wasmInstance)),
  ])
  return { body, query: createArrayExpression([edge]) }
}

const annotationWithArtifactGraph = withGdtDefaults(
  'GDT Annotation',
  addAnnotationGdt
)
const annotationWithEdgeQuery: ModelingCodemod<
  CommandArgsByName['GDT Annotation']
> = {
  ...annotationWithArtifactGraph,
  async run(context) {
    if (context.args.nodeToEdit) return annotationWithArtifactGraph.run(context)
    const edge = await resolveExperimentalPickedEdge(
      context,
      context.args.objects,
      true
    )
    if (isErr(edge)) return edge
    if (!edge)
      return withGdtQueries(
        'GDT Annotation',
        addAnnotationGdt,
        (args) => args.objects
      ).run(context)
    return withGdtDefaults('GDT Annotation', (args) =>
      addAnnotationGdt({ ...args, edgeQuery: edge.query })
    ).run(context)
  },
}

async function resolveExperimentalPickedFace(
  {
    kclManager,
    wasmInstance,
  }: Pick<
    Parameters<ModelingCodemod<CommandArgsByName['GDT Flatness']>['run']>[0],
    'kclManager' | 'wasmInstance'
  >,
  selection: Selections
) {
  const [selected] = selection.graphSelections
  const reference = selected?.entityRef
  if (
    selection.graphSelections.length !== 1 ||
    selection.otherSelections.length !== 0 ||
    reference?.type !== 'face' ||
    kclManager.fileSettings.experimentalFeatures?.type !== 'Allow'
  ) {
    return
  }

  const topology = getEngineTopologyFallbackNormalized(selected)
  const owner = topology?.geometryOwnerId ?? topology?.parentId
  if (!owner) {
    return
  }

  const face = reference.face_id
  const renderer = kclManager.sceneInfra?.localRenderer
  const body = renderer?.edgeSelectionTopology(owner)?.body
  const neighbours = body ? adjacentFaceIds(body, face) : []
  const code = kclManager.code
  const session = kclManager.engineCommandManager.engineSessionId
  const generation = kclManager.engineSceneGenerationSignal.peek()
  const result = await kclManager.rustContext.runtimeFilletFaceQueries(
    kclManager.ast,
    owner,
    [face, ...neighbours]
  )
  if (
    kclManager.code !== code ||
    kclManager.engineCommandManager.engineSessionId !== session ||
    kclManager.engineSceneGenerationSignal.peek() !== generation ||
    kclManager.sceneInfra?.localRenderer !== renderer
  ) {
    return new Error(
      'The scene changed while resolving this face. Select it again.'
    )
  }
  if (!result) return
  const [solid, [match, ...neighbourQueries]] = result
  if (match?.[0].type !== 'CallExpressionKw' || !match[1].includes(face)) {
    return
  }
  const expectOneFace = createLabeledArg(
    'expectCount',
    createLiteral(1, wasmInstance)
  )
  let faceQuery: Expr = match[0]
  if (match[1].length > 1) {
    if (!body) {
      return
    }
    if (!renderer?.isLoadedSceneCurrent()) {
      return new Error(
        'The scene changed while resolving this face. Select it again.'
      )
    }

    // A neighbour's query may itself match several faces. Check its entire
    // match set against every member of the picked face's query.
    const exportedFaces = new Set(body.faces)
    if (!match[1].every((id) => exportedFaces.has(id))) {
      return new Error(
        'Could not verify all face candidates in the loaded model.'
      )
    }
    const adjacency = new Map(
      match[1].map((id) => [id, adjacentFaceIds(body, id)])
    )
    const witness = neighbourQueries.find((candidate) => {
      if (!candidate || !candidate[1].every((id) => exportedFaces.has(id))) {
        return false
      }
      const selectedFaces = new Set(candidate[1])
      const matches = match[1].filter((id) =>
        adjacency.get(id)?.some((neighbour) => selectedFaces.has(neighbour))
      )
      return matches.length === 1 && matches[0] === face
    })
    if (!witness) {
      return new Error(
        'Could not identify one face from the selected geometry.'
      )
    }
    faceQuery = createCallExpressionStdLibKw('adjacentFaces', faceQuery, [
      createLabeledArg('to', witness[0]),
      expectOneFace,
    ])
  } else {
    faceQuery = {
      ...match[0],
      arguments: [...match[0].arguments, expectOneFace],
    }
  }
  return { owner, solid, faceQuery }
}

export async function resolveExperimentalSelectionReference(
  kclManager: Parameters<
    ModelingCodemod<CommandArgsByName['Fillet']>['run']
  >[0]['kclManager'],
  picked: Selection,
  wasmInstance: ModuleType
): Promise<Expr | Error | undefined> {
  const selection = { graphSelections: [picked], otherSelections: [] }
  const context = { kclManager, wasmInstance }
  if (picked.entityRef?.type === 'edge') {
    const edge = await resolveExperimentalPickedEdge(context, selection)
    return isErr(edge) ? edge : edge?.query
  }
  if (picked.entityRef?.type === 'face') {
    const face = await resolveExperimentalPickedFace(context, selection)
    return isErr(face) ? face : face?.faceQuery
  }
}

const flatnessWithArtifactGraph = withGdtDefaults(
  'GDT Flatness',
  addFlatnessGdt
)
const flatnessWithFaceQuery: ModelingCodemod<
  CommandArgsByName['GDT Flatness']
> = {
  ...flatnessWithArtifactGraph,
  async run(context) {
    if (context.args.nodeToEdit) return flatnessWithArtifactGraph.run(context)
    const face = await resolveExperimentalPickedFace(
      context,
      context.args.faces
    )
    if (isErr(face)) return face
    if (!face) return flatnessWithArtifactGraph.run(context)
    return withGdtDefaults('GDT Flatness', (args) =>
      addFlatnessGdt({ ...args, faceQuery: face.faceQuery })
    ).run(context)
  },
}

const withPickedSupportFace = <Args extends { nodeToEdit?: PathToNode }>(
  fallback: ModelingCodemod<Args>,
  getSelection: (args: Args) => Selections,
  add: (
    args: Args & {
      ast: Node<Program>
      artifactGraph: ArtifactGraph
      runtimeFace: { solid: Expr; face: Expr }
      variables: VariableMap
      wasmInstance: ModuleType
    }
  ) => ModelingCodemodResult
): ModelingCodemod<Args> => ({
  ...fallback,
  async run(context) {
    const { args, ast, kclManager, wasmInstance } = context
    if (args.nodeToEdit) return fallback.run(context)
    const picked = await resolveExperimentalPickedFace(
      context,
      getSelection(args)
    )
    if (isErr(picked)) return picked
    if (!picked) return fallback.run(context)
    return add({
      ...args,
      ast,
      artifactGraph: kclManager.artifactGraph,
      runtimeFace: {
        solid: picked.solid,
        face: createMemberExpression(
          picked.faceQuery,
          createLiteral(0, wasmInstance),
          true
        ),
      },
      variables: kclManager.variables,
      wasmInstance,
    })
  },
})

function firstQueryResult(query: Expr, wasmInstance: ModuleType): Expr {
  if (query.type === 'ArrayExpression' && query.elements.length === 1) {
    return query.elements[0]
  }
  return createMemberExpression(query, createLiteral(0, wasmInstance), true)
}

function singleGraphSelections(selection: Selections): Selections[] {
  if (selection.otherSelections.length > 0) return []
  return selection.graphSelections.map((item) => ({
    graphSelections: [item],
    otherSelections: [],
  }))
}

async function resolveGdtQueryTargets(
  context: Pick<
    Parameters<ModelingCodemod<CommandArgsByName['GDT Distance']>['run']>[0],
    'kclManager' | 'wasmInstance'
  >,
  selection: Selections | undefined
): Promise<GdtQueryTarget[] | Error | undefined> {
  const picks = selection ? singleGraphSelections(selection) : []
  if (!picks.length) return
  const queryTargets: GdtQueryTarget[] = []
  for (const pick of picks) {
    const face = await resolveExperimentalPickedFace(context, pick)
    if (isErr(face)) return face
    if (face) {
      queryTargets.push({
        kind: 'face',
        expr: firstQueryResult(face.faceQuery, context.wasmInstance),
      })
      continue
    }
    const edge = await resolveExperimentalPickedEdge(context, pick, true)
    if (isErr(edge)) return edge
    if (!edge) return undefined
    queryTargets.push({
      kind: 'edge',
      expr: firstQueryResult(edge.query, context.wasmInstance),
    })
  }
  return queryTargets
}

function withGdtQueries<Name extends CommandName>(
  name: Name,
  add: CompleteAddFunction<
    Name,
    AddFunction<
      Name,
      {
        artifactGraph: ArtifactGraph
        queryTargets?: GdtQueryTarget[]
      }
    >
  >,
  getSelection: (args: CommandArgsByName[Name]) => Selections | undefined
): ModelingCodemod<CommandArgsByName[Name]> {
  const fallback = withGdtDefaults(name, add)
  return {
    ...fallback,
    async run(context) {
      if ('nodeToEdit' in context.args && context.args.nodeToEdit) {
        return fallback.run(context)
      }
      const selection = getSelection(context.args)
      const queryTargets = await resolveGdtQueryTargets(context, selection)
      if (isErr(queryTargets)) return queryTargets
      if (!queryTargets) return fallback.run(context)
      return withGdtDefaults(name, (args) =>
        add(
          addCodemodArgs<
            Name,
            { artifactGraph: ArtifactGraph; queryTargets?: GdtQueryTarget[] }
          >(args, {
            ast: args.ast,
            artifactGraph: args.artifactGraph,
            wasmInstance: args.wasmInstance,
            queryTargets,
          })
        )
      ).run(context)
    },
  }
}

function withPickedFaces<Name extends 'Shell' | 'Delete Face'>(
  name: Name,
  add: CompleteAddFunction<
    Name,
    AddFunction<
      Name,
      {
        artifactGraph: ArtifactGraph
        runtimeFaces?: { solid: Expr; faces: Expr }
      }
    >
  >
): ModelingCodemod<CommandArgsByName[Name]> {
  const fallback = withArtifactGraph(name, add)
  return {
    ...fallback,
    async run(context) {
      const { args, ast, kclManager, wasmInstance } = context
      const picks = singleGraphSelections(args.faces)
      if (
        args.nodeToEdit ||
        picks.length === 0 ||
        !kclManager.sceneInfra?.localRenderer
      ) {
        return fallback.run(context)
      }
      let owner: string | undefined
      let solid: Expr | undefined
      const faces: Expr[] = []
      for (const pick of picks) {
        const face = await resolveExperimentalPickedFace(context, pick)
        if (isErr(face)) return face
        if (!face || (owner && owner !== face.owner)) {
          return fallback.run(context)
        }
        owner = face.owner
        solid = face.solid
        faces.push(face.faceQuery)
      }
      if (!solid) return fallback.run(context)
      return add(
        addCodemodArgs(args, {
          ast,
          artifactGraph: kclManager.artifactGraph,
          wasmInstance,
          runtimeFaces: {
            solid,
            faces:
              faces.length === 1
                ? faces[0]
                : createArrayExpression(
                    faces.map((face) => firstQueryResult(face, wasmInstance))
                  ),
          },
        })
      )
    },
  }
}

async function resolveExperimentalBoundaryEdge(
  {
    kclManager,
    wasmInstance,
  }: Pick<
    Parameters<ModelingCodemod<CommandArgsByName['Extrude']>['run']>[0],
    'kclManager' | 'wasmInstance'
  >,
  selection: Selections
) {
  const [picked] = selection.graphSelections
  const [other] = selection.otherSelections
  const primitive =
    other && isEnginePrimitiveSelection(other) && other.primitiveType === 'edge'
      ? other
      : undefined
  const renderer = kclManager.sceneInfra?.localRenderer
  const topology = picked && getEngineTopologyFallbackNormalized(picked)
  const owner =
    topology?.geometryOwnerId ??
    topology?.parentId ??
    primitive?.geometryOwnerId ??
    primitive?.parentEntityId
  const edgeId = picked?.engineEntityId ?? primitive?.entityId
  const primitiveIndex = topology?.primitiveIndex ?? primitive?.primitiveIndex
  if (
    selection.graphSelections.length + selection.otherSelections.length !== 1 ||
    !edgeId ||
    primitiveIndex === undefined ||
    !renderer ||
    !owner ||
    kclManager.fileSettings.experimentalFeatures?.type !== 'Allow'
  ) {
    return
  }
  const bodyTopology = renderer.edgeSelectionTopology(owner)?.body
  const pickedEdge = bodyTopology?.edges.find(([id]) => id === edgeId)
  if (!bodyTopology || !pickedEdge) {
    return
  }
  const pickedBoundaries = pickedEdge[3].flatMap((faceIndex) => {
    const face = bodyTopology.faces[faceIndex]
    if (!face) return []
    const boundary = renderer.faceBoundaryOrder(owner, face)
    const edge = boundary?.find(
      (candidate) =>
        candidate.id === edgeId && candidate.primitiveIndex === primitiveIndex
    )
    if (!boundary || !edge) return []
    // An inner loop can identify a rim shared by a bore wall and the cap.
    if (pickedEdge[3].length !== 1 && edge.loop !== 'INNER') return []
    return [{ face, boundary, loop: edge.loop }]
  })
  if (pickedBoundaries.length !== 1) {
    return
  }
  const [{ face, boundary, loop }] = pickedBoundaries
  const loopFilter =
    loop === 'INNER' || boundary.some((edge) => edge.loop === 'INNER')
      ? loop
      : undefined
  const candidates = loopFilter
    ? boundary.filter((edge) => edge.loop === loopFilter)
    : boundary
  const index = candidates.findIndex((candidate) => candidate.id === edgeId)

  const code = kclManager.code
  const session = kclManager.engineCommandManager.engineSessionId
  const generation = kclManager.engineSceneGenerationSignal.peek()
  const result = await kclManager.rustContext.runtimeFilletFaceQueries(
    kclManager.ast,
    owner,
    [face]
  )
  if (
    kclManager.code !== code ||
    kclManager.engineCommandManager.engineSessionId !== session ||
    kclManager.engineSceneGenerationSignal.peek() !== generation ||
    kclManager.sceneInfra.localRenderer !== renderer ||
    !renderer.isLoadedSceneCurrent()
  ) {
    return new Error(
      'The scene changed while resolving this edge. Select it again.'
    )
  }
  if (!result) return
  const match = result[1][0]
  if (match?.[1].length !== 1 || match[1][0] !== face) {
    return
  }
  const query = createCallExpressionStdLibKw('edgesOf', null, [
    createLabeledArg('boundaryOf', match[0]),
    ...(loopFilter
      ? [createLabeledArg('boundaryLoop', createLocalName(loopFilter))]
      : []),
    createLabeledArg('index', createLiteral(index, wasmInstance)),
    createLabeledArg(
      'expectCandidateCount',
      createLiteral(candidates.length, wasmInstance)
    ),
    createLabeledArg('expectCount', createLiteral(1, wasmInstance)),
  ])
  return { body: result[0], query }
}

const extrudeWithArtifactGraph = withArtifactGraph('Extrude', addExtrude)
const extrudeWithBoundaryQuery: ModelingCodemod<CommandArgsByName['Extrude']> =
  {
    ...extrudeWithArtifactGraph,
    async run(context) {
      const { args, ast, kclManager, wasmInstance } = context
      if (args.nodeToEdit) return extrudeWithArtifactGraph.run(context)
      const direction = args.direction
        ? await resolveExperimentalPickedEdge(context, args.direction, true)
        : undefined
      if (isErr(direction)) return direction
      const to = args.to
        ? await resolveExperimentalPickedFace(context, args.to)
        : undefined
      if (isErr(to)) return to
      const runtimeDirection = direction
        ? firstQueryResult(direction.query, wasmInstance)
        : undefined
      const runtimeTo = to
        ? firstQueryResult(to.faceQuery, wasmInstance)
        : undefined
      const applyExtrude = (boundaryEdge?: Expr) =>
        addExtrude({
          ...args,
          ast,
          artifactGraph: kclManager.artifactGraph,
          wasmInstance,
          boundaryEdge,
          runtimeDirection,
          runtimeTo,
        })
      const inputFace = await resolveExperimentalPickedFace(
        context,
        args.sketches
      )
      if (isErr(inputFace)) return inputFace
      if (inputFace) return applyExtrude(inputFace.faceQuery)
      const boundary =
        args.bodyType === 'SURFACE'
          ? await resolveExperimentalBoundaryEdge(context, args.sketches)
          : undefined
      if (isErr(boundary)) return boundary
      if (boundary) return applyExtrude(boundary.query)
      const inputEdge = await resolveExperimentalPickedEdge(
        context,
        args.sketches
      )
      if (isErr(inputEdge)) return inputEdge
      return applyExtrude(inputEdge?.query)
    },
  }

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
    if (!topology || !owner || !renderer) {
      return filletWithArtifactGraph.run(context)
    }
    const edges = renderer.edgeCandidates(owner, query)?.edges
    if (!edges?.some(({ id }) => id === pickedEdgeId)) {
      return filletWithArtifactGraph.run(context)
    }
    const code = kclManager.code
    const session = kclManager.engineCommandManager.engineSessionId
    const generation = kclManager.engineSceneGenerationSignal.peek()
    const sceneChanged = () =>
      kclManager.code !== code ||
      kclManager.engineCommandManager.engineSessionId !== session ||
      kclManager.engineSceneGenerationSignal.peek() !== generation ||
      kclManager.sceneInfra.localRenderer !== renderer ||
      !renderer.isLoadedSceneCurrent()
    const staleEdgeError = () =>
      new Error('The scene changed while resolving this edge. Select it again.')

    const experimentalEdge = await resolveExperimentalPickedEdge(
      context,
      args.selection
    )
    if (isErr(experimentalEdge)) return experimentalEdge
    if (experimentalEdge) {
      return addFillet({
        ...args,
        ast,
        artifactGraph: kclManager.artifactGraph,
        runtimeEdge: experimentalEdge,
        wasmInstance,
      })
    }

    const runtimeEdge = await kclManager.rustContext.runtimeFilletEdge(
      kclManager.ast,
      owner,
      reference.side_faces
    )
    const currentEdges = renderer.edgeCandidates(owner, query)?.edges
    if (
      sceneChanged() ||
      currentEdges?.length !== edges.length ||
      !currentEdges.some(({ id }) => id === pickedEdgeId)
    ) {
      return staleEdgeError()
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

const chamferWithArtifactGraph = withArtifactGraph('Chamfer', addChamfer)
const chamferWithEdgeQuery: ModelingCodemod<CommandArgsByName['Chamfer']> = {
  ...chamferWithArtifactGraph,
  async run(context) {
    const { args, ast, kclManager, wasmInstance } = context
    if (args.nodeToEdit) return chamferWithArtifactGraph.run(context)
    const edge = await resolveExperimentalPickedEdge(context, args.selection)
    if (isErr(edge)) return edge
    if (!edge) return chamferWithArtifactGraph.run(context)
    return addChamfer({
      ...args,
      ast,
      artifactGraph: kclManager.artifactGraph,
      runtimeEdge: edge,
      wasmInstance,
    })
  },
}

const blendWithArtifactGraph = withArtifactGraph('Blend', addBlend)
const blendWithQueries: ModelingCodemod<CommandArgsByName['Blend']> = {
  ...blendWithArtifactGraph,
  async run(context) {
    const { args, ast, kclManager, wasmInstance } = context
    const picks: Selections[] = [
      ...args.edges.graphSelections.map((pick) => ({
        graphSelections: [pick],
        otherSelections: [],
      })),
      ...args.edges.otherSelections.map((pick) => ({
        graphSelections: [],
        otherSelections: [pick],
      })),
    ]
    if (picks.length !== 2) return blendWithArtifactGraph.run(context)
    const runtimeEdges: Expr[] = []
    for (const pick of picks) {
      const edge =
        (await resolveExperimentalPickedEdge(context, pick, true)) ??
        (await resolveExperimentalBoundaryEdge(context, pick))
      if (isErr(edge)) return edge
      if (!edge) return blendWithArtifactGraph.run(context)
      runtimeEdges.push(
        createCallExpressionStdLibKw('getBoundedEdge', edge.body, [
          createLabeledArg('edge', firstQueryResult(edge.query, wasmInstance)),
        ])
      )
    }
    return addBlend({
      ...args,
      ast,
      artifactGraph: kclManager.artifactGraph,
      wasmInstance,
      runtimeEdges,
    })
  },
}

const withPickedEdgeAxis = <
  Args extends {
    across?: Selections
    edge?: Selections
    axisOrEdge?: string
    mode?: string
    nodeToEdit?: PathToNode
  },
>(
  fallback: ModelingCodemod<Args>,
  add: (
    args: Args & {
      ast: Node<Program>
      artifactGraph: ArtifactGraph
      runtimeAxis: Expr
      variables: VariableMap
      wasmInstance: ModuleType
    }
  ) => ModelingCodemodResult
): ModelingCodemod<Args> => ({
  ...fallback,
  async run(context) {
    const { args, ast, kclManager, wasmInstance } = context
    const selection =
      args.across ??
      ((args.axisOrEdge ?? args.mode) === 'Edge' ? args.edge : undefined)
    if (args.nodeToEdit || !selection) return fallback.run(context)
    const edge = await resolveExperimentalPickedEdge(context, selection)
    if (isErr(edge)) return edge
    if (!edge) return fallback.run(context)
    return add({
      ...args,
      ast,
      artifactGraph: kclManager.artifactGraph,
      runtimeAxis: createMemberExpression(
        edge.query,
        createLiteral(0, wasmInstance),
        true
      ),
      variables: kclManager.variables,
      wasmInstance,
    })
  },
})

export const modelingCommandCodemods = {
  'Named View': withArtifactGraph('Named View', addNamedView, {
    focusPath: false,
  }),
  Extrude: extrudeWithBoundaryQuery,
  Sweep: withPickedSupportFace(
    withArtifactGraph('Sweep', addSweep),
    (args) => args.sketches,
    addSweep
  ),
  Loft: withArtifactGraph('Loft', addLoft),
  Revolve: withPickedEdgeAxis(
    withArtifactGraph('Revolve', addRevolve),
    addRevolve
  ),
  Shell: withPickedFaces('Shell', addShell),
  Hole: withPickedSupportFace(
    withArtifactGraph('Hole', addHole),
    (args) => args.face,
    addHole
  ),
  'Boolean Subtract': withArtifactGraph('Boolean Subtract', addSubtract),
  'Boolean Union': withArtifactGraph('Boolean Union', addUnion),
  'Boolean Intersect': withArtifactGraph('Boolean Intersect', addIntersect),
  'Boolean Split': withArtifactGraph('Boolean Split', addSplit),
  'Offset plane': withPickedSupportFace(
    withArtifactGraphAndVariables('Offset plane', addOffsetPlane),
    (args) => args.plane,
    addOffsetPlane
  ),
  Helix: withPickedEdgeAxis(withArtifactGraph('Helix', addHelix), addHelix),
  'Helical Gear': withAst('Helical Gear', addHelicalGear),
  'Herringbone Gear': withAst('Herringbone Gear', addHerringboneGear),
  'Spur Gear': withAst('Spur Gear', addSpurGear),
  'Ring Gear': withAst('Ring Gear', addRingGear),
  Fillet: withSolidEdgeSelections(filletWithLiveEdgeLookup),
  Chamfer: withSolidEdgeSelections(chamferWithEdgeQuery),
  Appearance: withArtifactGraph('Appearance', addAppearance),
  Delete: withArtifactGraph('Delete', addDelete, {
    focusPath: false,
  }),
  Translate: withArtifactGraph('Translate', addTranslate),
  Rotate: withArtifactGraph('Rotate', addRotate),
  Scale: withArtifactGraph('Scale', addScale),
  Clone: withArtifactGraph('Clone', addClone),
  'Mirror 3D': withPickedSupportFace(
    withPickedEdgeAxis(
      withArtifactGraphAndVariables('Mirror 3D', addMirror3D),
      addMirror3D
    ),
    (args) => args.across,
    ({ runtimeFace, ...args }) =>
      addMirror3D({
        ...args,
        runtimeAxis: createCallExpressionStdLibKw(
          'planeOf',
          runtimeFace.solid,
          [createLabeledArg('face', runtimeFace.face)]
        ),
      })
  ),
  'Pattern Circular 3D': withArtifactGraph(
    'Pattern Circular 3D',
    addPatternCircular3D
  ),
  'Pattern Linear 3D': withArtifactGraph(
    'Pattern Linear 3D',
    addPatternLinear3D
  ),
  'GDT Flatness': flatnessWithFaceQuery,
  'GDT Straightness': withSolidEdgeSelections(
    withGdtQueries(
      'GDT Straightness',
      addStraightnessGdt,
      (args) => args.objects
    ),
    'objects'
  ),
  'GDT Circularity': withSolidEdgeSelections(
    withGdtQueries(
      'GDT Circularity',
      addCircularityGdt,
      (args) => args.objects
    ),
    'objects'
  ),
  'GDT Cylindricity': withSolidEdgeSelections(
    withGdtQueries(
      'GDT Cylindricity',
      addCylindricityGdt,
      (args) => args.objects
    ),
    'objects'
  ),
  'GDT Position': withSolidEdgeSelections(
    withGdtQueries('GDT Position', addPositionGdt, (args) => args.objects),
    'objects'
  ),
  'GDT Profile': withSolidEdgeSelections(
    withGdtQueries('GDT Profile', addProfileGdt, (args) => args.objects),
    'objects'
  ),
  'GDT Distance': withSolidEdgeSelections(distanceCodemod, 'objects'),
  'GDT Perpendicularity': withSolidEdgeSelections(
    withGdtQueries(
      'GDT Perpendicularity',
      addPerpendicularityGdt,
      (args) => args.objects
    ),
    'objects'
  ),
  'GDT Angularity': withSolidEdgeSelections(
    withGdtQueries('GDT Angularity', addAngularityGdt, (args) => args.objects),
    'objects'
  ),
  'GDT Concentricity': withSolidEdgeSelections(
    withGdtQueries(
      'GDT Concentricity',
      addConcentricityGdt,
      (args) => args.objects
    ),
    'objects'
  ),
  'GDT Symmetry': withSolidEdgeSelections(
    withGdtQueries('GDT Symmetry', addSymmetryGdt, (args) => args.objects),
    'objects'
  ),
  'GDT Runout': withSolidEdgeSelections(
    withGdtQueries('GDT Runout', addRunoutGdt, (args) => args.objects),
    'objects'
  ),
  'GDT Parallelism': withSolidEdgeSelections(
    withGdtQueries(
      'GDT Parallelism',
      addParallelismGdt,
      (args) => args.objects
    ),
    'objects'
  ),
  'GDT Annotation': withSolidEdgeSelections(annotationWithEdgeQuery, 'objects'),
  'GDT Note': withAst('GDT Note', addNoteGdt),
  'GDT Datum': withGdtQueries('GDT Datum', addDatumGdt, (args) => args.faces),
  'Flip Surface': withArtifactGraph('Flip Surface', addFlipSurface),
  'Join Surfaces': withArtifactGraph('Join Surfaces', addJoinSurfaces),
  'Delete Face': withPickedFaces('Delete Face', addDeleteFace),
  Blend: blendWithQueries,
} satisfies CommandCodemods
