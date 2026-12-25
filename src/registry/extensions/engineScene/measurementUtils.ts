import type {
  DistanceType,
  ModelingCmd,
  Point3d,
  UnitArea,
  UnitLength,
  UnitVolume,
} from '@kittycad/lib'
import type { Artifact } from '@src/lang/std/artifactGraph'
import { engineIdForArtifact } from '@src/lang/std/kclNamedViews'
import type { ArtifactGraph } from '@src/lang/wasm'
import { getModelingData } from '@src/lib/engineConnection/utils'
import { getEngineTopologyFallbackNormalized } from '@src/lib/primitiveBodySelection'
import {
  isDefaultPlaneSelection,
  isEnginePrimitiveSelection,
  isEngineRegionSelection,
} from '@src/lib/selections'
import type { Selection, Selections } from '@src/machines/modelingSharedTypes'

export type DistanceMode = 'euclidean' | 'x' | 'y' | 'z'
export type MeasurementSelectionKind =
  | 'face'
  | 'edge'
  | 'curve'
  | 'body'
  | 'other'

export type MeasurementEntity = {
  id: string
  kind: MeasurementSelectionKind
}

export const distanceModes: Array<{ value: DistanceMode; label: string }> = [
  { value: 'euclidean', label: '3D' },
  { value: 'x', label: 'X' },
  { value: 'y', label: 'Y' },
  { value: 'z', label: 'Z' },
]

const faceArtifactTypes: ReadonlySet<Artifact['type']> = new Set([
  'wall',
  'cap',
  'edgeCut',
  'primitiveFace',
])

const edgeArtifactTypes: ReadonlySet<Artifact['type']> = new Set([
  'sweepEdge',
  'edgeCutEdge',
  'primitiveEdge',
])

const bodyArtifactTypes: ReadonlySet<Artifact['type']> = new Set([
  'sweep',
  'compositeSolid',
])

const areaUnitByLengthUnit: Record<UnitLength, UnitArea> = {
  mm: 'mm2',
  cm: 'cm2',
  m: 'm2',
  in: 'in2',
  ft: 'ft2',
  yd: 'yd2',
}

const volumeUnitByLengthUnit: Record<UnitLength, UnitVolume> = {
  mm: 'mm3',
  cm: 'cm3',
  m: 'm3',
  in: 'in3',
  ft: 'ft3',
  yd: 'yd3',
}

const millimetersByLengthUnit: Record<UnitLength, number> = {
  mm: 1,
  cm: 10,
  m: 1000,
  in: 25.4,
  ft: 304.8,
  yd: 914.4,
}

const lengthUnitConversionDecimalPlaces = 7

function getMeasurementKindForArtifact(
  artifact: Artifact | undefined
): MeasurementSelectionKind {
  if (!artifact) {
    return 'other'
  }

  if (faceArtifactTypes.has(artifact.type)) {
    return 'face'
  }

  if (edgeArtifactTypes.has(artifact.type)) {
    return 'edge'
  }

  if (artifact.type === 'segment') {
    return 'curve'
  }

  if (bodyArtifactTypes.has(artifact.type)) {
    return 'body'
  }

  return 'other'
}

function getMeasurementKindForEntityType(
  entityType: string
): MeasurementSelectionKind {
  if (entityType === 'face') {
    return 'face'
  }

  if (entityType === 'edge') {
    return 'edge'
  }

  if (entityType === 'curve' || entityType === 'segment') {
    return 'curve'
  }

  if (entityType === 'solid3d' || entityType === 'object') {
    return 'body'
  }

  return 'other'
}

function getBodyEntityIdForSelection(
  selection: Selection,
  artifactGraph?: ArtifactGraph
): string | null {
  const artifact = selection.artifact
  if (!artifactGraph || !artifact) {
    return selection.engineEntityId ?? artifact?.id ?? null
  }

  if (artifact.type === 'sweep' || artifact.type === 'compositeSolid') {
    return engineIdForArtifact({
      id: artifact.id,
      artifact,
      artifactGraph,
    })
  }

  if (artifact.type === 'pattern') {
    if (!selection.engineEntityId) {
      return null
    }

    const sourceArtifact = artifactGraph.get(selection.engineEntityId)
    if (
      sourceArtifact?.type === 'sweep' ||
      sourceArtifact?.type === 'compositeSolid'
    ) {
      return engineIdForArtifact({
        id: sourceArtifact.id,
        artifact: sourceArtifact,
        artifactGraph,
      })
    }

    return selection.engineEntityId
  }

  return selection.engineEntityId ?? artifact.id
}

function getEntitiesForGraphSelection(
  selection: Selection,
  artifactGraph?: ArtifactGraph
): MeasurementEntity[] {
  const artifact = selection.artifact
  // Face API artifacts may describe lineage (an adjacent face or source
  // sketch), rather than the entity the user actually selected.
  const reference = selection.entityRef
  if (reference) {
    switch (reference.type) {
      case 'annotation':
        return [{ id: reference.annotation_id, kind: 'other' }]
      case 'edge': {
        const id =
          selection.engineEntityId ??
          (artifact &&
          (artifact.type === 'primitiveEdge' ||
            artifact.type === 'sweepEdge' ||
            artifact.type === 'edgeCutEdge')
            ? artifact.id
            : undefined)
        return id ? [{ id, kind: 'edge' }] : []
      }
      case 'face':
        return [{ id: reference.face_id, kind: 'face' }]
      case 'solid2d_edge':
        return [{ id: reference.edge_id, kind: 'curve' }]
      case 'segment':
        return [{ id: reference.segment_id, kind: 'curve' }]
      case 'solid3d': {
        const id = getBodyEntityIdForSelection(
          {
            ...selection,
            artifact: artifactGraph?.get(reference.solid3d_id) ?? artifact,
            engineEntityId: selection.engineEntityId ?? reference.solid3d_id,
          },
          artifactGraph
        )
        return id ? [{ id, kind: 'body' }] : []
      }
      case 'plane':
        return [{ id: reference.plane_id, kind: 'other' }]
      case 'solid2d':
        return [{ id: reference.solid2d_id, kind: 'other' }]
      case 'region':
        return [{ id: reference.region_id, kind: 'other' }]
      case 'helix':
        return [{ id: reference.helix_id, kind: 'other' }]
      case 'vertex':
        return selection.engineEntityId
          ? [{ id: selection.engineEntityId, kind: 'other' }]
          : []
    }
  }
  const kind = getMeasurementKindForArtifact(selection.artifact)
  if (
    kind === 'body' ||
    (artifact?.type === 'pattern' && selection.engineEntityId)
  ) {
    const id = getBodyEntityIdForSelection(selection, artifactGraph)
    return id ? [{ id, kind: 'body' }] : []
  }

  if (selection.engineEntityId) {
    return [
      {
        id: selection.engineEntityId,
        kind,
      },
    ]
  }

  if (!artifact?.id) {
    return []
  }

  if (artifact.type !== 'pattern') {
    return [
      {
        id: artifact.id,
        kind: getMeasurementKindForArtifact(artifact),
      },
    ]
  }

  return dedupeMeasurementEntities([
    ...artifact.copyIds.map((id) => ({ id, kind: 'body' as const })),
    ...artifact.copyFaceIds.map((id) => ({ id, kind: 'face' as const })),
    ...artifact.copyEdgeIds.map((id) => ({ id, kind: 'edge' as const })),
  ])
}

function dedupeMeasurementEntities(
  entities: MeasurementEntity[]
): MeasurementEntity[] {
  const measurementEntities = new Map<string, MeasurementEntity>()
  for (const entity of entities) {
    if (!measurementEntities.has(entity.id)) {
      measurementEntities.set(entity.id, entity)
    }
  }
  return [...measurementEntities.values()]
}

export function getMeasurementEntities(
  selectionRanges: Selections,
  artifactGraph?: ArtifactGraph
): MeasurementEntity[] {
  return dedupeMeasurementEntities([
    ...selectionRanges.graphSelections.flatMap((selection) =>
      getEntitiesForGraphSelection(selection, artifactGraph)
    ),
    ...selectionRanges.otherSelections.flatMap(
      (selection): MeasurementEntity[] => {
        if (isEnginePrimitiveSelection(selection)) {
          return [
            {
              id: selection.entityId,
              kind: getMeasurementKindForEntityType(selection.primitiveType),
            },
          ]
        }
        if (isEngineRegionSelection(selection)) {
          return [{ id: selection.id, kind: 'other' }]
        }
        if (isDefaultPlaneSelection(selection)) {
          return [{ id: selection.id, kind: 'other' }]
        }
        return []
      }
    ),
  ])
}

/**
 * Resolve reference-only topology before choosing a measurement operation.
 * A failed row fails the whole set: dropping it could turn distance into length.
 */
export async function resolveMeasurementEntities(
  selectionRanges: Selections,
  artifactGraph: ArtifactGraph,
  sendModelingCommand: (cmd: ModelingCmd) => Promise<unknown>
): Promise<MeasurementEntity[] | Error> {
  const resolvedGraphSelections: Selection[] = []
  for (const selection of selectionRanges.graphSelections) {
    if (
      selection.entityRef?.type !== 'edge' ||
      getEntitiesForGraphSelection(selection, artifactGraph).length > 0
    ) {
      if (selection.entityRef?.type === 'vertex' && !selection.engineEntityId) {
        return new Error(
          'Unable to resolve the selected vertex for measurement.'
        )
      }
      resolvedGraphSelections.push(selection)
      continue
    }
    const topology = getEngineTopologyFallbackNormalized(selection)
    if (
      !topology ||
      !Number.isInteger(topology.primitiveIndex) ||
      topology.primitiveIndex < 0 ||
      topology.primitiveIndex > 0xffffffff
    ) {
      return new Error('Unable to resolve the selected edge for measurement.')
    }
    const objectId = getBodyEntityIdForSelection(
      {
        artifact: artifactGraph.get(topology.parentId),
        engineEntityId: topology.parentId,
      },
      artifactGraph
    )
    if (!objectId)
      return new Error('Unable to resolve the selected edge for measurement.')
    try {
      const result = getModelingData(
        await sendModelingCommand({
          type: 'solid3d_get_edge_uuid',
          object_id: objectId,
          edge_index: topology.primitiveIndex,
        }),
        'solid3d_get_edge_uuid',
        'Unable to resolve the selected edge for measurement.'
      )
      if (result.type === 'error') return result.error
      const data = result.data
      if (
        !data ||
        typeof data !== 'object' ||
        !('edge_id' in data) ||
        typeof data.edge_id !== 'string' ||
        data.edge_id.length === 0
      ) {
        return new Error('Unable to resolve the selected edge for measurement.')
      }
      resolvedGraphSelections.push({
        ...selection,
        engineEntityId: data.edge_id,
      })
    } catch (error) {
      return error instanceof Error
        ? error
        : new Error('Unable to resolve the selected edge for measurement.')
    }
  }
  const entities = getMeasurementEntities(
    { ...selectionRanges, graphSelections: resolvedGraphSelections },
    artifactGraph
  )
  for (const entity of entities) {
    if (entity.kind !== 'curve') continue
    const segment = artifactGraph.get(entity.id)
    if (segment?.type !== 'segment') continue
    const path = artifactGraph.get(segment.pathId)
    if (path?.type !== 'path' || !path.consumed || !path.sweepId) continue

    // A swept profile can keep the segment UUID on the resulting solid edge.
    const fallback = 'Unable to resolve the selected segment for measurement.'
    try {
      const result = getModelingData(
        await sendModelingCommand({
          type: 'get_entity_type',
          entity_id: entity.id,
        }),
        'get_entity_type',
        fallback
      )
      if (result.type === 'error') return result.error
      const entityType = result.data?.entity_type
      if (typeof entityType !== 'string') return new Error(fallback)
      if (entityType === 'edge') entity.kind = 'edge'
    } catch (error) {
      return error instanceof Error ? error : new Error(fallback)
    }
  }
  return entities
}

export function graphSelectionsReferenceCurrentArtifacts(
  selectionRanges: Selections,
  artifactGraph: ArtifactGraph
): boolean {
  return selectionRanges.graphSelections.every((selection) => {
    if (!selection.artifact) {
      return true
    }

    return artifactGraph.get(selection.artifact.id) === selection.artifact
  })
}

export function getMeasurementEntityIds(
  selectionRanges: Selections,
  artifactGraph?: ArtifactGraph
): string[] {
  return getMeasurementEntities(selectionRanges, artifactGraph).map(
    (entity) => entity.id
  )
}

export function getDistanceTypeForMode(mode: DistanceMode): DistanceType {
  if (mode === 'euclidean') {
    return { type: 'euclidean' }
  }
  return { type: 'on_axis', axis: mode }
}

/**
 * Display labels for the analysis panel. These carry Unicode superscripts
 * because the unit dropdowns are native selects and an <option> cannot hold
 * <sup> markup. The engine still receives the plain union values.
 */
export const unitAreaLabels: Record<UnitArea, string> = {
  mm2: 'mm\u00b2',
  cm2: 'cm\u00b2',
  dm2: 'dm\u00b2',
  m2: 'm\u00b2',
  km2: 'km\u00b2',
  in2: 'in\u00b2',
  ft2: 'ft\u00b2',
  yd2: 'yd\u00b2',
}

export const unitVolumeLabels: Record<UnitVolume, string> = {
  mm3: 'mm\u00b3',
  cm3: 'cm\u00b3',
  m3: 'm\u00b3',
  in3: 'in\u00b3',
  ft3: 'ft\u00b3',
  yd3: 'yd\u00b3',
  ml: 'mL',
  l: 'L',
  usfloz: 'US fl oz',
  usgal: 'US gal',
}

export function getAreaUnit(unit: UnitLength): UnitArea {
  return areaUnitByLengthUnit[unit]
}

export function getVolumeUnit(unit: UnitLength): UnitVolume {
  return volumeUnitByLengthUnit[unit]
}

/** Converts engine length measurements, returned in millimeters, to a display unit. */
export function convertLengthFromMm(value: number, unit: UnitLength): number {
  const roundedValue = Number(
    (value / millimetersByLengthUnit[unit]).toFixed(
      lengthUnitConversionDecimalPlaces
    )
  )
  return Object.is(roundedValue, -0) ? 0 : roundedValue
}

export function formatDistance(value: number): string {
  if (!Number.isFinite(value)) {
    return '-'
  }

  const absoluteValue = Math.abs(value)
  if (
    absoluteValue !== 0 &&
    (absoluteValue >= 100_000 || absoluteValue < 0.001)
  ) {
    return value.toExponential(3)
  }

  return value.toLocaleString(undefined, {
    maximumFractionDigits: 4,
  })
}

export function formatPoint3d(point: Point3d): string {
  return `${formatDistance(point.x)}, ${formatDistance(point.y)}, ${formatDistance(point.z)}`
}
