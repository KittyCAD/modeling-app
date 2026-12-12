import type { KclManager } from '@src/lang/KclManager'
import type { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import { getBodySelectionFromPrimitiveParentEntityId } from '@src/lib/primitiveBodySelection'
import {
  getPrimitiveSelectionForEntity,
  getSelectionReferences,
  isEnginePrimitiveSelection,
} from '@src/lib/selections'
import type { ArtifactGraph } from '@src/lang/wasm'
import type { Selections } from '@src/machines/modelingSharedTypes'

export async function describeLocalKclSelection({
  selections,
  kclManager,
  engineCommandManager,
}: {
  selections: Selections
  kclManager: KclManager
  engineCommandManager: ConnectionManager
}): Promise<string | Error> {
  const artifactGraph: ArtifactGraph = kclManager.artifactGraph
  const wasmInstance = await kclManager.wasmInstancePromise
  const referenceArgs = {
    artifactGraph,
    engineCommandManager,
    kclManager,
    wasmInstance,
  }
  const baseReferences = await getSelectionReferences({
    ...referenceArgs,
    graphSelections: selections.graphSelections,
    defaultPlaneSelections: [],
    enginePrimitives: selections.otherSelections.filter(
      isEnginePrimitiveSelection
    ),
  })

  async function faceReference(faceId: string) {
    const primitive = await getPrimitiveSelectionForEntity(
      faceId,
      engineCommandManager,
      artifactGraph
    )
    if (primitive?.primitiveType !== 'face' || !primitive.parentEntityId) {
      return new Error('The selected face has no KCL reference.')
    }
    const bodySelection = getBodySelectionFromPrimitiveParentEntityId(
      primitive.parentEntityId,
      artifactGraph,
      { lookUpPatternCopies: true }
    )
    if (!bodySelection) {
      return new Error('The selected face has no source body in this KCL file.')
    }
    const bodyReferences = await getSelectionReferences({
      ...referenceArgs,
      graphSelections: [bodySelection],
      defaultPlaneSelections: [],
      enginePrimitives: [],
    })
    const bodyCode = bodyReferences.find(
      (reference) => reference.label === 'Body'
    )?.code
    if (!bodyCode) {
      return new Error('The selected face has no source body in this KCL file.')
    }
    return {
      bodyCode,
      faceCode: `faceId(${bodyCode}, index = ${primitive.primitiveIndex})`,
    }
  }

  const lines = baseReferences
    .filter(
      (reference) => reference.label !== 'Edge' && reference.label !== 'Face'
    )
    .map(
      (reference) =>
        `Selected ${reference.label === 'Region' ? 'Profile' : reference.label}: ${reference.code}`
    )

  for (const selection of selections.graphSelections) {
    if (selection.entityRef?.type === 'face') {
      const face = await faceReference(selection.entityRef.face_id)
      if (face instanceof Error) return face
      lines.push(
        `Selected Body: ${face.bodyCode}; Selected Face: ${face.faceCode}`
      )
    }
    if (selection.entityRef?.type === 'edge') {
      const entityRef = selection.entityRef
      if (entityRef.side_faces.length !== 2) {
        return new Error('The selected edge needs two source faces in KCL.')
      }
      const sideFaces = await Promise.all(
        entityRef.side_faces.map((faceId) => faceReference(faceId))
      )
      const endFaces = await Promise.all(
        (entityRef.end_faces ?? []).map((faceId) => faceReference(faceId))
      )
      const allFaces = [...sideFaces, ...endFaces]
      const failure = allFaces.find((face) => face instanceof Error)
      if (failure) return failure
      const faces = allFaces.filter(
        (face): face is { bodyCode: string; faceCode: string } =>
          !(face instanceof Error)
      )
      if (faces.some((face) => face.bodyCode !== faces[0].bodyCode)) {
        return new Error('The selected edge spans multiple source bodies.')
      }
      const side = faces.slice(0, sideFaces.length).map((face) => face.faceCode)
      const end = faces.slice(sideFaces.length).map((face) => face.faceCode)
      const edgeParts = [`sideFaces = [${side.join(', ')}]`]
      if (end.length) edgeParts.push(`endFaces = [${end.join(', ')}]`)
      if (entityRef.index !== undefined)
        edgeParts.push(`index = ${entityRef.index}`)
      lines.push(
        `Selected Body: ${faces[0].bodyCode}; Selected Edge: { ${edgeParts.join(', ')} }`
      )
    }
  }

  for (const selection of selections.otherSelections.filter(
    isEnginePrimitiveSelection
  )) {
    if (selection.primitiveType === 'face') {
      const face = await faceReference(selection.entityId)
      if (face instanceof Error) return face
      lines.push(
        `Selected Body: ${face.bodyCode}; Selected Face: ${face.faceCode}`
      )
    }
  }

  const hasUnresolvedEdge = baseReferences.some(
    (reference) =>
      reference.label === 'Edge' &&
      !reference.code.trimStart().startsWith('{') &&
      !selections.graphSelections.some(
        (selection) => selection.entityRef?.type === 'edge'
      )
  )
  if (hasUnresolvedEdge) {
    return new Error('The selected edge cannot be represented in KCL yet.')
  }
  if (!lines.length) return 'None'
  return [...new Set(lines)].join('\n')
}
