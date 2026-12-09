import {
  getModelingData,
  getParentEntityIdForEntity,
} from '@src/lib/engineConnection/utils'
import type {
  BoundingBox,
  FaceIsPlanar,
  ModelingCmd,
  Point3d,
} from '@kittycad/lib'

import type { UnitLength } from '@rust/kcl-lib/bindings/ModelingCmd'
import type { Node } from '@rust/kcl-lib/bindings/Node'
import { createArrayExpression, createLiteral } from '@src/lang/create'
import { toUtf16 } from '@src/lang/errors'
import {
  getSketchBlockForPathArtifact,
  getSweepFromSuspectedSweepSurface,
} from '@src/lang/std/artifactGraph'
import { isEnginePrimitiveSelection } from '@src/lang/queryAst'
import { defaultPlaneNameToKcl } from '@src/lib/planes'
import type {
  Artifact,
  ArtifactId,
  ArtifactGraph,
  CallExpressionKw,
  Expr,
  Program,
} from '@src/lang/wasm'
import { baseUnitToNumericSuffix } from '@src/lang/wasm'
import type { ModelingCommandSchema } from '@src/lib/commandBarConfigs/modelingCommandConfig'
import type { KclCommandValue } from '@src/lib/commandTypes'
import { getCalculatedKclExpressionValue } from '@src/lib/kclHelpers'
import type RustContext from '@src/lib/rustContext'
import { normalizeEntityReference } from '@src/lib/selections'
import { isErr } from '@src/lib/trap'
import {
  DEFAULT_DEFAULT_LENGTH_UNIT,
  KCL_PLANE_XY,
  KCL_PLANE_XZ,
  KCL_PLANE_YZ,
} from '@src/lib/constants'
import {
  baseUnitToMm,
  isArray,
  isNonNullable,
  roundOff,
  uuidv4,
} from '@src/lib/utils'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type {
  EnginePrimitiveSelection,
  Selection,
  Selections,
} from '@src/machines/modelingSharedTypes'
import type { ConnectionManager } from '@src/lib/engineConnection/connectionManager'

type Axis = 'x' | 'y' | 'z'
type GdtFramePlane =
  | typeof KCL_PLANE_XY
  | typeof KCL_PLANE_XZ
  | typeof KCL_PLANE_YZ
type GdtFramePositionSigns = readonly [number, number]
type GdtFrameDefaultsFromNormal = {
  framePlane: GdtFramePlane
  framePositionSigns: GdtFramePositionSigns
}

export type DistanceSelectionTarget = {
  selection: Selection | EnginePrimitiveSelection
  isEdge: boolean
}

export type DistanceMeasurement =
  | [DistanceSelectionTarget]
  | [DistanceSelectionTarget, DistanceSelectionTarget]

export type DistanceFrame = {
  framePosition?: KclCommandValue
  framePlane?: string
}

const AXIS_INFERENCE_TOLERANCE = 0.05
const AXES: Axis[] = ['x', 'y', 'z']

type GdtCommandData =
  | ModelingCommandSchema['GDT Flatness']
  | ModelingCommandSchema['GDT Datum']
  | ModelingCommandSchema['GDT Position']
  | ModelingCommandSchema['GDT Profile']
  | ModelingCommandSchema['GDT Perpendicularity']
  | ModelingCommandSchema['GDT Angularity']
  | ModelingCommandSchema['GDT Concentricity']
  | ModelingCommandSchema['GDT Symmetry']
  | ModelingCommandSchema['GDT Parallelism']
  | ModelingCommandSchema['GDT Annotation']

export const GDT_FONT_SIZE_TO_BOUNDING_BOX_AVERAGE_RATIO = 0.07

function getSelectionsFromGdtData(
  data: GdtCommandData
): Selections | undefined {
  if ('objects' in data) {
    return data.objects
  }
  if ('faces' in data) {
    return data.faces
  }
  return undefined
}

function visitAstNodes(value: unknown, onNode: (node: unknown) => void): void {
  if (typeof value !== 'object' || value === null) {
    return
  }

  onNode(value)

  if (isArray(value)) {
    value.forEach((item) => visitAstNodes(item, onNode))
    return
  }

  Object.values(value).forEach((item) => visitAstNodes(item, onNode))
}

function isGdtCall(node: unknown): node is Node<CallExpressionKw> {
  if (
    typeof node !== 'object' ||
    node === null ||
    !('type' in node) ||
    node.type !== 'CallExpressionKw' ||
    !('callee' in node)
  ) {
    return false
  }

  const callee = node.callee
  if (
    typeof callee !== 'object' ||
    callee === null ||
    !('type' in callee) ||
    callee.type !== 'Name' ||
    !('path' in callee)
  ) {
    return false
  }

  const path = callee.path
  if (!isArray(path) || path.length !== 1) {
    return false
  }

  const firstPathEntry = path[0]
  return (
    typeof firstPathEntry === 'object' &&
    firstPathEntry !== null &&
    'name' in firstPathEntry &&
    firstPathEntry.name === 'gdt'
  )
}

function getSourceTextForExpr(
  expr: Expr,
  sourceCode: string | undefined
): string | undefined {
  if (
    sourceCode &&
    Number.isFinite(expr.start) &&
    Number.isFinite(expr.end) &&
    expr.end > expr.start
  ) {
    return sourceCode
      .slice(toUtf16(expr.start, sourceCode), toUtf16(expr.end, sourceCode))
      .trim()
  }

  if (expr.type === 'Literal') {
    return expr.raw
  }

  if (expr.type === 'Name') {
    return [...expr.path.map(({ name }) => name), expr.name.name].join('::')
  }

  return undefined
}

export function getExistingGdtFontSize(
  ast: Node<Program> | undefined,
  sourceCode?: string
): KclCommandValue | undefined {
  if (!ast) {
    return undefined
  }

  let fontSize: KclCommandValue | undefined

  visitAstNodes(ast, (node) => {
    if (!isGdtCall(node)) {
      return
    }

    const fontSizeArg = node.arguments?.find(
      (arg) => arg.label?.name === 'fontSize'
    )
    if (!fontSizeArg) {
      return
    }

    const valueText = getSourceTextForExpr(fontSizeArg.arg, sourceCode)
    if (!valueText) {
      return
    }

    fontSize = {
      valueAst: structuredClone(fontSizeArg.arg),
      valueCalculated: valueText,
      valueText,
    }
  })

  return fontSize
}

function deduplicateArtifactIds(entityIds: ArtifactId[]): ArtifactId[] {
  return [...new Set(entityIds)]
}

export function getEngineEntityIdsForGdtSelections(
  selections: Selections | undefined
): ArtifactId[] {
  if (!selections) {
    return []
  }

  const entityIds = selections.graphSelections.flatMap((selection) => {
    if (selection.engineEntityId) {
      return [selection.engineEntityId]
    }
    if (selection.entityRef?.type === 'face') {
      return [selection.entityRef.face_id]
    }

    const artifact = selection.artifact
    if (!artifact?.id) {
      return []
    }

    if (artifact.type !== 'pattern') {
      return [artifact.id]
    }

    return [
      ...artifact.copyIds,
      ...artifact.copyFaceIds,
      ...artifact.copyEdgeIds,
    ]
  })

  const primitiveIds = selections.otherSelections.flatMap((selection) =>
    typeof selection === 'object' &&
    'type' in selection &&
    selection.type === 'enginePrimitive' &&
    (selection.primitiveType === 'edge' || selection.primitiveType === 'face')
      ? [selection.entityId]
      : []
  )
  return deduplicateArtifactIds([...entityIds, ...primitiveIds])
}

export function getPlanarFaceEntityIdsForGdtSelections(
  selections: Selections | undefined
): ArtifactId[] {
  if (!selections) {
    return []
  }

  const entityIds = selections.graphSelections.flatMap((selection) => {
    const artifact = selection.artifact

    if (artifact?.type === 'pattern') {
      return artifact.copyFaceIds
    }

    if (
      artifact?.type === 'cap' ||
      artifact?.type === 'wall' ||
      artifact?.type === 'primitiveFace'
    ) {
      return [selection.engineEntityId ?? artifact.id]
    }

    if (artifact?.type === 'edgeCut') {
      return [artifact.surfaceId, selection.engineEntityId, artifact.id].filter(
        (id): id is ArtifactId => Boolean(id)
      )
    }

    return []
  })

  return deduplicateArtifactIds(entityIds)
}

function getDecisiveAxis(
  values: Record<Axis, number>,
  compare: (left: number, right: number) => number
): Axis | undefined {
  const sortedAxes = [...AXES].sort((left, right) =>
    compare(values[left], values[right])
  )
  const bestAxis = sortedAxes[0]
  const nextAxis = sortedAxes[1]
  if (!bestAxis || !nextAxis) {
    return undefined
  }

  const bestValue = values[bestAxis]
  const nextValue = values[nextAxis]
  if (!Number.isFinite(bestValue) || !Number.isFinite(nextValue)) {
    return undefined
  }

  const scale = Math.max(...Object.values(values).map(Math.abs), 1)
  if (Math.abs(bestValue - nextValue) <= scale * AXIS_INFERENCE_TOLERANCE) {
    return undefined
  }

  return bestAxis
}

function getFeaturePlaneForNormalAxis(axis: Axis): GdtFramePlane {
  if (axis === 'x') {
    return KCL_PLANE_YZ
  }
  if (axis === 'y') {
    return KCL_PLANE_XZ
  }
  return KCL_PLANE_XY
}

function getFramePlaneForFeaturePlane(
  featurePlane: GdtFramePlane
): GdtFramePlane {
  if (featurePlane === KCL_PLANE_XY) {
    return KCL_PLANE_XZ
  }
  return KCL_PLANE_XY
}

function getDominantNormalAxis(normal: Point3d): Axis | undefined {
  return getDecisiveAxis(
    {
      x: Math.abs(normal.x),
      y: Math.abs(normal.y),
      z: Math.abs(normal.z),
    },
    (left, right) => right - left
  )
}

export function getDefaultGdtFramePlaneFromNormal(
  normal: Point3d
): GdtFramePlane | undefined {
  const axis = getDominantNormalAxis(normal)
  if (!axis) {
    return undefined
  }

  return getFramePlaneForFeaturePlane(getFeaturePlaneForNormalAxis(axis))
}

export function getDefaultGdtFramePositionSignsFromNormal(
  normal: Point3d
): GdtFramePositionSigns | undefined {
  const axis = getDominantNormalAxis(normal)
  if (!axis) {
    return undefined
  }

  if (axis === 'x') {
    return [normal.x >= 0 ? 1 : -1, 1]
  }
  if (axis === 'y') {
    return [1, normal.y >= 0 ? 1 : -1]
  }

  return [1, normal.z >= 0 ? 1 : -1]
}

function getDefaultGdtFrameDefaultsFromNormal(
  normal: Point3d
): GdtFrameDefaultsFromNormal | undefined {
  const framePlane = getDefaultGdtFramePlaneFromNormal(normal)
  const framePositionSigns = getDefaultGdtFramePositionSignsFromNormal(normal)

  if (!framePlane || !framePositionSigns) {
    return undefined
  }

  return {
    framePlane,
    framePositionSigns,
  }
}

export function getDefaultGdtFramePlaneFromBoundingBox(
  dimensions: BoundingBox['dimensions']
): GdtFramePlane | undefined {
  const axis = getDecisiveAxis(
    {
      x: dimensions.x,
      y: dimensions.y,
      z: dimensions.z,
    },
    (left, right) => left - right
  )
  if (!axis) {
    return undefined
  }

  return getFramePlaneForFeaturePlane(getFeaturePlaneForNormalAxis(axis))
}

export function getAverageBoundingBoxDimension(
  dimensions: BoundingBox['dimensions']
): number | undefined {
  const nonZeroDimensions = [dimensions.x, dimensions.y, dimensions.z].filter(
    (dimension) => Number.isFinite(dimension) && dimension > 0
  )

  if (nonZeroDimensions.length === 0) {
    return undefined
  }

  return roundOff(
    nonZeroDimensions.reduce((sum, dimension) => sum + dimension, 0) /
      nonZeroDimensions.length,
    4
  )
}

function createFramePositionCommandValue(
  xValue: number,
  yValue: number,
  wasmInstance: ModuleType
): KclCommandValue {
  const valueText = `[${xValue}, ${yValue}]`
  return {
    valueAst: createArrayExpression([
      createLiteral(xValue, wasmInstance),
      createLiteral(yValue, wasmInstance),
    ]),
    valueCalculated: valueText,
    valueText,
  }
}

function createFontSizeCommandValue(
  averageDimension: number,
  outputUnit: UnitLength,
  wasmInstance: ModuleType
): KclCommandValue {
  const value = roundOff(
    averageDimension * GDT_FONT_SIZE_TO_BOUNDING_BOX_AVERAGE_RATIO,
    4
  )
  const valueAst = createLiteral(
    value,
    wasmInstance,
    baseUnitToNumericSuffix(outputUnit),
    4
  )
  const valueText = valueAst.raw

  return {
    valueAst,
    valueCalculated: valueText,
    valueText,
  }
}

function getNormalFromPlanarFace(face: FaceIsPlanar): Point3d | undefined {
  const normal = face.z_axis
  if (
    !normal ||
    !Number.isFinite(normal.x) ||
    !Number.isFinite(normal.y) ||
    !Number.isFinite(normal.z) ||
    (normal.x === 0 && normal.y === 0 && normal.z === 0)
  ) {
    return undefined
  }

  return normal
}

async function getGeometryData<T extends ModelingCmd['type']>(
  engine: ConnectionManager,
  cmd: ModelingCmd & { type: T }
) {
  try {
    const response = await engine.sendSceneCommand({
      type: 'modeling_cmd_req',
      cmd_id: uuidv4(),
      cmd,
    })
    const result = getModelingData(
      response,
      cmd.type,
      'Could not query geometry.'
    )
    return result.type === 'data' ? result.data : undefined
  } catch {
    return undefined
  }
}

export async function resolveDistanceEdgeSelections(
  selections: Selections,
  engine: ConnectionManager
): Promise<Selections> {
  // Leave the shared viewport selection alone. Resolve face references from
  // the exact picked edge when Distance needs them.
  const resolvedEdges = await Promise.all(
    selections.otherSelections.map(
      async (selection): Promise<Selection | undefined> => {
        if (
          !isEnginePrimitiveSelection(selection) ||
          selection.primitiveType !== 'edge'
        )
          return undefined

        const response = await getGeometryData(engine, {
          type: 'query_entity_type',
          entity_id: selection.entityId,
        })
        const reference = normalizeEntityReference(response?.reference)
        const entityRef =
          reference?.type === 'edge'
            ? reference
            : { type: 'edge' as const, side_faces: [] }
        return {
          entityRef,
          engineEntityId: selection.entityId,
          engineTopologyFallback: selection.parentEntityId
            ? {
                parentId: selection.parentEntityId,
                primitiveIndex: selection.primitiveIndex,
              }
            : undefined,
        }
      }
    )
  )
  return {
    graphSelections: [
      ...selections.graphSelections,
      ...resolvedEdges.filter(isNonNullable),
    ],
    otherSelections: selections.otherSelections.filter(
      (_, index) => !resolvedEdges[index]
    ),
  }
}

async function getPlanarFaceNormal(
  engine: ConnectionManager,
  entityId: ArtifactId
): Promise<Point3d | undefined> {
  const face = await getGeometryData(engine, {
    type: 'face_is_planar',
    object_id: entityId,
  })
  return face && getNormalFromPlanarFace(face)
}

async function getDefaultGdtFrameDefaultsFromSelectionNormals({
  engineCommandManager,
  selections,
}: {
  engineCommandManager: ConnectionManager
  selections: Selections | undefined
}): Promise<GdtFrameDefaultsFromNormal | undefined> {
  const faceEntityIds = getPlanarFaceEntityIdsForGdtSelections(selections)

  for (const entityId of faceEntityIds) {
    const normal = await getPlanarFaceNormal(engineCommandManager, entityId)
    if (!normal) {
      continue
    }

    const defaults = getDefaultGdtFrameDefaultsFromNormal(normal)
    if (defaults) {
      return defaults
    }
  }

  return undefined
}

async function getBoundingBoxForGdtEntities({
  engineCommandManager,
  entityIds,
  outputUnit,
  includeEntireScene = false,
}: {
  engineCommandManager: ConnectionManager
  entityIds: ArtifactId[]
  outputUnit: UnitLength
  includeEntireScene?: boolean
}): Promise<BoundingBox | undefined> {
  if (entityIds.length === 0 && !includeEntireScene) {
    return undefined
  }

  return getGeometryData(engineCommandManager, {
    type: 'bounding_box',
    entity_ids: entityIds,
    output_unit: outputUnit,
  })
}

export async function withDefaultGdtFrameDefaults<T extends GdtCommandData>({
  data,
  engineCommandManager,
  ast,
  sourceCode,
  outputUnit = DEFAULT_DEFAULT_LENGTH_UNIT,
  wasmInstance,
}: {
  data: T
  engineCommandManager: ConnectionManager
  ast?: Node<Program>
  sourceCode?: string
  outputUnit?: UnitLength
  wasmInstance: ModuleType
}): Promise<T> {
  const selections = getSelectionsFromGdtData(data)
  const entityIds = getEngineEntityIdsForGdtSelections(selections)
  const existingFontSize = data.fontSize
    ? undefined
    : getExistingGdtFontSize(ast, sourceCode)
  let nextData =
    existingFontSize === undefined
      ? data
      : {
          ...data,
          fontSize: existingFontSize,
        }
  let hasResolvedFramePlane = Boolean(nextData.framePlane)
  let framePositionSigns: GdtFramePositionSigns | undefined
  const shouldQueryNormalDefaults =
    !nextData.framePlane || !nextData.framePosition

  if (shouldQueryNormalDefaults) {
    const defaultsFromNormal =
      await getDefaultGdtFrameDefaultsFromSelectionNormals({
        engineCommandManager,
        selections,
      })

    if (defaultsFromNormal) {
      framePositionSigns = defaultsFromNormal.framePositionSigns
      hasResolvedFramePlane = true
      if (
        !nextData.framePlane &&
        defaultsFromNormal.framePlane !== KCL_PLANE_XY
      ) {
        nextData = {
          ...nextData,
          framePlane: defaultsFromNormal.framePlane,
        }
      }
    }
  }

  if (nextData.framePosition && hasResolvedFramePlane && nextData.fontSize) {
    return nextData
  }

  const needsSelectionBoundingBox =
    !hasResolvedFramePlane || !nextData.framePosition
  const selectionBoundingBox = needsSelectionBoundingBox
    ? await getBoundingBoxForGdtEntities({
        engineCommandManager,
        entityIds,
        outputUnit,
      })
    : undefined

  if (!hasResolvedFramePlane && selectionBoundingBox) {
    const framePlaneFromBoundingBox = getDefaultGdtFramePlaneFromBoundingBox(
      selectionBoundingBox.dimensions
    )

    if (framePlaneFromBoundingBox) {
      hasResolvedFramePlane = true
      if (framePlaneFromBoundingBox !== KCL_PLANE_XY) {
        nextData = {
          ...nextData,
          framePlane: framePlaneFromBoundingBox,
        }
      }
    }
  }

  const averageDimension =
    !nextData.framePosition && selectionBoundingBox
      ? getAverageBoundingBoxDimension(selectionBoundingBox.dimensions)
      : undefined

  if (!nextData.framePosition && averageDimension !== undefined) {
    const [xSign, ySign] = framePositionSigns ?? [1, 1]

    nextData = {
      ...nextData,
      framePosition: createFramePositionCommandValue(
        averageDimension * xSign,
        averageDimension * ySign,
        wasmInstance
      ),
    }
  }

  if (!nextData.fontSize) {
    const modelBoundingBox = await getBoundingBoxForGdtEntities({
      engineCommandManager,
      entityIds: [],
      outputUnit,
      includeEntireScene: true,
    })
    const modelAverageDimension = modelBoundingBox
      ? getAverageBoundingBoxDimension(modelBoundingBox.dimensions)
      : undefined

    if (modelAverageDimension === undefined) {
      return nextData
    }

    nextData = {
      ...nextData,
      fontSize: createFontSizeCommandValue(
        modelAverageDimension,
        outputUnit,
        wasmInstance
      ),
    }
  }

  return nextData
}

function getDistanceFramePlaneFromDirection(
  direction: Point3d
): GdtFramePlane | undefined {
  const values = [direction.x, direction.y, direction.z]
  if (!values.every(Number.isFinite) || Math.hypot(...values) === 0) {
    return undefined
  }
  // Choose the standard plane that retains the most of the measurement.
  // Prefer XY for horizontal distances, then XZ when the distance is vertical.
  const normalAxes: Axis[] = ['z', 'y', 'x']
  const normalAxis = normalAxes.reduce((best, axis) =>
    Math.abs(direction[axis]) < Math.abs(direction[best]) ? axis : best
  )
  return getFeaturePlaneForNormalAxis(normalAxis)
}

function planeContainsDirection(
  plane: GdtFramePlane,
  direction: Point3d
): boolean {
  const normal =
    plane === KCL_PLANE_XY
      ? direction.z
      : plane === KCL_PLANE_XZ
        ? direction.y
        : direction.x
  return (
    Math.hypot(direction.x, direction.y, direction.z) > 0 &&
    Math.abs(normal) <=
      Math.hypot(direction.x, direction.y, direction.z) *
        AXIS_INFERENCE_TOLERANCE
  )
}

function createDistanceFramePositionCommandValue(
  setback: number | undefined,
  outputUnit: UnitLength,
  wasmInstance: ModuleType
): KclCommandValue {
  // Add a little extra clearance in either setback direction.
  const offset = createLiteral(
    roundOff((setback ?? 20) * 1.1, 4),
    wasmInstance,
    setback === undefined ? 'Mm' : baseUnitToNumericSuffix(outputUnit),
    4
  )
  const zero = createLiteral(
    0,
    wasmInstance,
    baseUnitToNumericSuffix(outputUnit),
    4
  )
  const valueText = `[${zero.raw}, ${offset.raw}]`
  return {
    valueAst: createArrayExpression([zero, offset]),
    valueText,
    valueCalculated: valueText,
  }
}

function distanceSetback(bounds: BoundingBox | undefined): number | undefined {
  if (!bounds) return undefined
  return getAverageBoundingBoxDimension(bounds.dimensions)
}

/** All points and bounds must use the same length unit. */
export function getOutsideDistanceSetback(
  from: Point3d,
  to: Point3d,
  plane: string,
  bounds: BoundingBox,
  minimumMargin = 0
): number | undefined {
  const axes: [Axis, Axis] | undefined =
    plane === KCL_PLANE_XY
      ? ['x', 'y']
      : plane === KCL_PLANE_XZ
        ? ['x', 'z']
        : plane === KCL_PLANE_YZ
          ? ['y', 'z']
          : undefined
  if (!axes || !bounds.center) return undefined
  const [x, y] = axes
  const dx = to[x] - from[x],
    dy = to[y] - from[y]
  const length = Math.hypot(dx, dy)
  if (!Number.isFinite(length) || length === 0) return undefined
  // Match the engine's plane-local perpendicular, oriented toward local +Y.
  const flip = dx < 0 ? -1 : 1
  const px = (-dy / length) * flip,
    py = (dx / length) * flip
  const project = (point: Point3d) =>
    px * (point[x] - bounds.center[x]) + py * (point[y] - bounds.center[y])
  const a = project(from),
    b = project(to)
  const extent =
    (Math.abs(px) * bounds.dimensions[x] +
      Math.abs(py) * bounds.dimensions[y]) /
    2
  const margin = distanceSetback(bounds)
  if (
    ![a, b, extent].every(Number.isFinite) ||
    extent < 0 ||
    margin === undefined
  )
    return undefined
  const sign = a + b < 0 ? -1 : 1
  const clearance =
    Math.max(0, extent - Math.min(sign * a, sign * b)) +
    Math.max(
      margin * GDT_FONT_SIZE_TO_BOUNDING_BOX_AVERAGE_RATIO,
      minimumMargin
    )
  // The engine renders the dimension line at 0.8 * offset.y. Leaders use 1.0.
  return (sign * Math.ceil((clearance / 0.8) * 10000)) / 10000
}

async function getGdtFontHeight(
  fontSize: KclCommandValue | undefined,
  outputUnit: UnitLength,
  rustContext: RustContext
): Promise<number | undefined> {
  if (!fontSize) return undefined
  const calculated = await getCalculatedKclExpressionValue(
    `(${fontSize.valueText}) / 1${outputUnit}`,
    rustContext
  )
  if (isErr(calculated) || 'errors' in calculated) return undefined
  const height = Number.parseFloat(calculated.valueAsString)
  return Number.isFinite(height) && height > 0 ? height : undefined
}

function getDistanceSourceSketch(
  artifact: Artifact | undefined,
  graph: ArtifactGraph
) {
  const visited = new Set<ArtifactId>()
  while (artifact && !visited.has(artifact.id)) {
    visited.add(artifact.id)
    let parentId: ArtifactId | null | undefined
    switch (artifact.type) {
      case 'sketchBlock':
        return artifact
      case 'path': {
        const sketch = getSketchBlockForPathArtifact(artifact, graph)
        if (sketch) return sketch
        parentId = artifact.originPathId
        break
      }
      case 'sweep':
      case 'segment':
      case 'solid2d':
        parentId = artifact.pathId
        break
      case 'wall':
      case 'cap': {
        const sweep = getSweepFromSuspectedSweepSurface(artifact.id, graph)
        if (isErr(sweep)) return undefined
        parentId = sweep.pathId
        break
      }
      case 'sweepEdge':
        parentId = artifact.sweepId
        break
      case 'primitiveFace':
      case 'primitiveEdge':
        parentId = artifact.solidId
        break
      case 'compositeSolid':
      case 'plane':
      case 'planeOfFace':
      case 'startSketchOnFace':
      case 'startSketchOnPlane':
      case 'sketchBlockConstraint':
      case 'edgeCut':
      case 'edgeCutEdge':
      case 'helix':
      case 'importedGeometry':
      case 'gdtAnnotation':
      case 'namedView':
      case 'pattern':
        return undefined
    }
    artifact = parentId ? graph.get(parentId) : undefined
  }
}

// Plane aliases and offsets have already been evaluated in the artifact graph.
function distanceSourcePlane(
  targets: readonly DistanceSelectionTarget[],
  graph: ArtifactGraph | undefined,
  edges?: readonly DistanceEdge[]
): GdtFramePlane | undefined {
  if (!graph) return undefined
  const selections = targets.map(({ selection }) => selection)
  const artifacts = selections.map((selection, index) => {
    const adjacentFaces = edges?.[index]?.sides
    if (adjacentFaces?.length) return adjacentFaces.map((id) => graph.get(id))
    if (isEnginePrimitiveSelection(selection)) return []
    if (selection.entityRef?.type === 'edge')
      return selection.entityRef.side_faces.map((id) => graph.get(id))
    return [
      selection.artifact ??
        (selection.entityRef?.type === 'face'
          ? graph.get(selection.entityRef.face_id)
          : undefined),
    ]
  })
  const parents = selections.map((s) =>
    graph.get(
      (isEnginePrimitiveSelection(s)
        ? s.parentEntityId
        : s.engineTopologyFallback?.parentId) ?? ''
    )
  )
  const sketches = [...artifacts.flat(), ...parents]
    .map((artifact) => getDistanceSourceSketch(artifact, graph))
    .filter((s) => s !== undefined)
  const planes = sketches.map((sketch) => {
    if (sketch.standardPlane)
      return defaultPlaneNameToKcl(sketch.standardPlane).replace('-', '')
    const axis =
      sketch.planeInfo && getDominantNormalAxis(sketch.planeInfo.zAxis)
    return axis ? getFeaturePlaneForNormalAxis(axis) : undefined
  })
  const plane = planes[0]
  if (plane !== 'XY' && plane !== 'XZ' && plane !== 'YZ') return undefined
  if (planes.some((p) => p !== plane)) return undefined
  const [first, second] = artifacts
  if (
    artifacts.length === 2 &&
    first.some(
      (a) =>
        a?.type === 'cap' &&
        second.some(
          (b) =>
            b?.type === 'cap' &&
            b.sweepId === a.sweepId &&
            b.subType !== a.subType
        )
    )
  ) {
    return getFramePlaneForFeaturePlane(plane)
  }
  return plane
}

/** A closed circle's bounds may contain only its seam vertex. */
async function distanceCircleCenter(
  engine: ConnectionManager,
  id: string,
  scale: number
): Promise<Point3d | undefined> {
  const curve = await getGeometryData(engine, {
    type: 'curve_get_type',
    curve_id: id,
  })
  if (!curve || !['arc', 'nurbs'].includes(curve.curve_type)) return undefined
  const response = await getGeometryData(engine, {
    type: 'curve_get_control_points',
    curve_id: id,
  })
  if (!response) return undefined
  const points = response.control_points.map((p) => ({
    x: p.x / scale,
    y: p.y / scale,
    z: p.z / scale,
  }))
  if (
    points.length < 4 ||
    points.some((p) => AXES.some((axis) => !Number.isFinite(p[axis])))
  )
    return undefined
  const midpoint = (axis: Axis) =>
    (Math.min(...points.map((p) => p[axis])) +
      Math.max(...points.map((p) => p[axis]))) /
    2
  const center = { x: midpoint('x'), y: midpoint('y'), z: midpoint('z') }
  if (curve.curve_type === 'nurbs') {
    if (points.length !== 9) return undefined
    const radii = [0, 2, 4, 6].map((i) => ({
      x: points[i].x - center.x,
      y: points[i].y - center.y,
      z: points[i].z - center.z,
    }))
    const radius = Math.hypot(radii[0].x, radii[0].y, radii[0].z)
    if (!radius) return undefined
    const tolerance = radius * 1e-6
    for (let i = 0; i < 4; i++) {
      const a = radii[i],
        b = radii[(i + 1) % 4]
      if (
        Math.abs(Math.hypot(a.x, a.y, a.z) - radius) > tolerance ||
        Math.abs(a.x * b.x + a.y * b.y + a.z * b.z) > radius * tolerance ||
        AXES.some(
          (axis) =>
            Math.abs(
              points[2 * i + 1][axis] - center[axis] - a[axis] - b[axis]
            ) > tolerance
        )
      )
        return undefined
    }
  }
  return center
}

type DistanceEdge = {
  id?: string
  parentId?: string | null
  sides: string[]
  findIdByFaces: boolean
}

type DistanceEdgeGeometry = DistanceEdge & {
  bounds?: BoundingBox
  start?: Point3d
  end?: Point3d
  center?: Point3d
  closed?: boolean
}

type DistanceBoundsQuery = (ids: string[]) => Promise<BoundingBox | undefined>

function getDistanceEntityId(
  selection: DistanceSelectionTarget['selection']
): string | undefined {
  return isEnginePrimitiveSelection(selection)
    ? selection.entityId
    : getEngineEntityIdsForGdtSelections({
        graphSelections: [selection],
        otherSelections: [],
      })[0]
}

async function getDistanceEdge(
  selection: DistanceSelectionTarget['selection'],
  engine: ConnectionManager,
  locateAdjacentFaces: boolean
): Promise<DistanceEdge> {
  const primitive = isEnginePrimitiveSelection(selection)
  const id = getDistanceEntityId(selection)
  const reference =
    !primitive && selection.entityRef?.type === 'edge'
      ? selection.entityRef
      : undefined
  let sides =
    reference?.side_faces ??
    (!primitive &&
    (selection.artifact?.type === 'segment' ||
      selection.artifact?.type === 'sweepEdge')
      ? (selection.artifact.commonSurfaceIds ?? [])
      : [])
  let parentId: string | null | undefined
  if (
    locateAdjacentFaces &&
    id &&
    !sides.length &&
    (primitive || selection.engineTopologyFallback)
  ) {
    parentId = (await getParentEntityIdForEntity(id, engine)) ?? null
    if (parentId) {
      const adjacent = await getGeometryData(engine, {
        type: 'solid3d_get_all_edge_faces',
        object_id: parentId,
        edge_id: id,
      })
      if (adjacent) sides = adjacent.faces
    }
  }
  return {
    id,
    parentId,
    sides,
    findIdByFaces: Boolean(
      !id &&
        reference &&
        sides.length &&
        !reference.end_faces?.length &&
        reference.index === undefined
    ),
  }
}

async function getDistanceEdgeGeometry(
  edge: DistanceEdge,
  engine: ConnectionManager,
  outputUnit: UnitLength,
  boundingBox: DistanceBoundsQuery | undefined,
  between: boolean
): Promise<DistanceEdgeGeometry> {
  let { id, parentId } = edge
  if (edge.findIdByFaces) {
    const parent = await getParentEntityIdForEntity(edge.sides[0], engine)
    if (parent) {
      const common = await getGeometryData(engine, {
        type: 'solid3d_get_common_edge',
        object_id: parent,
        face_ids: edge.sides,
      })
      if (common?.edge) {
        id = common.edge
        parentId = parent
      }
    }
  }
  if (!id) return edge

  const scale = baseUnitToMm(outputUnit)
  const point = (p: Point3d): Point3d => ({
    x: p.x / scale,
    y: p.y / scale,
    z: p.z / scale,
  })
  const [bounds, endpoints] = await Promise.all([
    boundingBox?.([id]),
    getGeometryData(engine, {
      type: 'curve_get_end_points',
      curve_id: id,
    }),
  ])
  const geometry: DistanceEdgeGeometry = {
    ...edge,
    id,
    parentId,
    bounds,
    center: bounds?.center,
  }
  if (!endpoints) return geometry
  const start = point(endpoints.start)
  const end = point(endpoints.end)
  const closed =
    Math.hypot(end.x - start.x, end.y - start.y, end.z - start.z) <=
    1e-6 / scale
  let center = geometry.center
  if (between) {
    if (closed) {
      center = (await distanceCircleCenter(engine, id, scale)) ?? center
    } else if (!center) {
      const curve = await getGeometryData(engine, {
        type: 'curve_get_type',
        curve_id: id,
      })
      if (
        curve?.curve_type === 'line' &&
        AXES.every(
          (axis) => Number.isFinite(start[axis]) && Number.isFinite(end[axis])
        )
      ) {
        center = {
          x: (start.x + end.x) / 2,
          y: (start.y + end.y) / 2,
          z: (start.z + end.z) / 2,
        }
      }
    }
  }
  return { ...geometry, start, end, center, closed }
}

async function getSharedDistancePlane(
  [first, second]: DistanceEdge[],
  engine: ConnectionManager
): Promise<GdtFramePlane | undefined> {
  if (!second) return undefined
  for (const id of first.sides) {
    if (!second.sides.includes(id)) continue
    const normal = await getPlanarFaceNormal(engine, id)
    const axis = normal && getDominantNormalAxis(normal)
    if (axis) return getFeaturePlaneForNormalAxis(axis)
  }
  return undefined
}

async function getDistanceTargetCenter(
  { selection, isEdge }: DistanceSelectionTarget,
  engine: ConnectionManager,
  outputUnit: UnitLength,
  boundingBox: DistanceBoundsQuery
): Promise<Point3d | undefined> {
  if (isEdge) {
    const edge = await getDistanceEdge(selection, engine, false)
    return (
      await getDistanceEdgeGeometry(edge, engine, outputUnit, boundingBox, true)
    ).center
  }
  const id = getDistanceEntityId(selection)
  if (!id) return undefined
  const face = await getGeometryData(engine, {
    type: 'face_get_center',
    object_id: id,
  })
  if (!face) return undefined
  const { x, y, z } = face.pos
  if (![x, y, z].every(Number.isFinite)) return undefined
  const scale = baseUnitToMm(outputUnit)
  return { x: x / scale, y: y / scale, z: z / scale }
}

function getDistancePlane(
  from: Point3d | undefined,
  to: Point3d | undefined,
  preferred: GdtFramePlane | undefined
): GdtFramePlane | undefined {
  if (!from || !to) return undefined
  const direction = { x: to.x - from.x, y: to.y - from.y, z: to.z - from.z }
  return preferred && planeContainsDirection(preferred, direction)
    ? preferred
    : getDistanceFramePlaneFromDirection(direction)
}

async function getDistanceSetback({
  targets,
  modelBounds,
  plane,
  fontHeight,
  engine,
  boundingBox,
}: {
  targets: DistanceEdgeGeometry[]
  modelBounds?: BoundingBox
  plane: string
  fontHeight?: number
  engine: ConnectionManager
  boundingBox: DistanceBoundsQuery
}): Promise<number | undefined> {
  const [a, b] = targets
  const from = targets.length === 1 ? a?.start : a?.center
  const to = targets.length === 1 ? a?.end : b?.center
  let bounds = modelBounds
  if (from && to) {
    const parents = await Promise.all(
      targets.map(async ({ parentId, id }) =>
        parentId === undefined && id
          ? await getParentEntityIdForEntity(id, engine)
          : parentId
      )
    )
    const bodyBounds =
      parents.length && parents.every((id) => id !== null && id !== undefined)
        ? await boundingBox([...new Set(parents)])
        : undefined
    bounds = bodyBounds ?? modelBounds ?? (await boundingBox([]))
  }
  const margin =
    targets.length === 1
      ? 2 *
        Math.max(
          (distanceSetback(bounds) ?? 0) *
            GDT_FONT_SIZE_TO_BOUNDING_BOX_AVERAGE_RATIO,
          fontHeight ?? 0
        )
      : 0
  const outside =
    from && to && bounds
      ? getOutsideDistanceSetback(from, to, plane, bounds, margin)
      : undefined
  if (outside !== undefined) return outside
  const ids = deduplicateArtifactIds(
    targets.flatMap((target) => (target.id ? [target.id] : []))
  )
  const selectedBounds =
    ids.length > 1
      ? await boundingBox(ids)
      : targets.find((target) => target.bounds)?.bounds
  return (
    distanceSetback(selectedBounds) ??
    distanceSetback(bounds ?? (await boundingBox([])))
  )
}

export async function getDistanceFrameDefaults({
  data,
  measurements,
  engineCommandManager: engine,
  artifactGraph: graph,
  outputUnit = DEFAULT_DEFAULT_LENGTH_UNIT,
  wasmInstance,
  rustContext,
}: {
  data: Pick<
    ModelingCommandSchema['GDT Distance'],
    'framePlane' | 'framePosition' | 'fontSize'
  >
  measurements: DistanceMeasurement[]
  engineCommandManager: ConnectionManager
  artifactGraph?: ArtifactGraph
  outputUnit?: UnitLength
  wasmInstance: ModuleType
  rustContext: RustContext
}): Promise<
  | Error
  | {
      fontSize?: KclCommandValue
      frames: DistanceFrame[]
    }
> {
  let sceneBounds: Promise<BoundingBox | undefined> | undefined
  const boundingBox: DistanceBoundsQuery = (entityIds) => {
    if (!entityIds.length && sceneBounds) return sceneBounds
    const query = getBoundingBoxForGdtEntities({
      engineCommandManager: engine,
      entityIds,
      outputUnit,
      includeEntireScene: true,
    })
    if (!entityIds.length) sceneBounds = query
    return query
  }
  const inheritedFont = data.fontSize
  const modelBounds = !inheritedFont ? await boundingBox([]) : undefined
  const average = distanceSetback(modelBounds)
  const fontSize =
    inheritedFont ??
    (average !== undefined
      ? createFontSizeCommandValue(average, outputUnit, wasmInstance)
      : undefined)
  const fontHeight =
    measurements[0]?.length === 1 && !data.framePosition
      ? await getGdtFontHeight(fontSize, outputUnit, rustContext)
      : undefined
  const frames = await Promise.all(
    measurements.map(async (targets): Promise<DistanceFrame | Error> => {
      if (targets.length === 2 && data.framePlane && data.framePosition)
        return {}
      if (targets.some(({ isEdge }) => !isEdge)) {
        if (data.framePlane) return {}
        const preferred = distanceSourcePlane(targets, graph)
        const [from, to] = await Promise.all(
          targets.map((target) =>
            getDistanceTargetCenter(target, engine, outputUnit, boundingBox)
          )
        )
        // Face centers are a direction hint. The renderer anchors leaders on
        // the underlying surface, so leave the setback to KCL.
        return {
          framePlane: getDistancePlane(from, to, preferred) ?? preferred,
        }
      }

      const between = targets.length === 2
      const edges = await Promise.all(
        targets.map(({ selection }) =>
          getDistanceEdge(selection, engine, between && !data.framePlane)
        )
      )
      const preferred = data.framePlane
        ? undefined
        : distanceSourcePlane(targets, graph, edges)
      const knownPlane =
        data.framePlane ?? (await getSharedDistancePlane(edges, engine))
      if (between && knownPlane && data.framePosition) {
        return {
          framePlane: data.framePlane ? undefined : knownPlane,
        }
      }

      const geometry = await Promise.all(
        edges.map((edge) =>
          getDistanceEdgeGeometry(
            edge,
            engine,
            outputUnit,
            between || !data.framePosition ? boundingBox : undefined,
            between
          )
        )
      )
      const [first, second] = geometry
      if (!between && first.closed) {
        return new Error(
          'Edge length requires distinct endpoints. Select two objects to measure from a closed edge.'
        )
      }
      const plane =
        knownPlane ??
        getDistancePlane(
          second ? first.center : first.start,
          second ? second.center : first.end,
          preferred
        ) ??
        preferred ??
        KCL_PLANE_XY
      return {
        framePlane: data.framePlane ? undefined : plane,
        framePosition: data.framePosition
          ? undefined
          : createDistanceFramePositionCommandValue(
              await getDistanceSetback({
                targets: geometry,
                modelBounds,
                plane,
                fontHeight,
                engine,
                boundingBox,
              }),
              outputUnit,
              wasmInstance
            ),
      }
    })
  )
  const defaults: DistanceFrame[] = []
  for (const frame of frames) {
    if (isErr(frame)) return frame
    defaults.push(frame)
  }
  return { fontSize, frames: defaults }
}
