import { exportSketches } from '@src/lib/openCascade/sketchExport'
import { collectBoundaries, exportModelGlb } from '@src/lib/openCascade/glb'
import { createOcctEngine } from '@src/lib/openCascade/engine'
import { executeWithModelingEngine } from '@src/lib/kcl/execution/runtime'
import type { KclSourceSnapshot } from '@src/lib/kcl/execution/sources'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { OpenCascadeInstance } from 'replicad-opencascadejs'

export async function executeWithOpenCascade(
  snapshot: KclSourceSnapshot,
  wasm: Promise<ModuleType>,
  oc: OpenCascadeInstance,
  configuration: object,
  signal: AbortSignal
) {
  signal.throwIfAborted()
  const engine = createOcctEngine(oc, signal)
  try {
    const state = await executeWithModelingEngine(
      snapshot,
      wasm,
      engine,
      configuration
    )
    signal.throwIfAborted()
    const result = exportGeometry(oc, engine)
    if (result instanceof Error) return result
    for (const artifact of state.artifactGraph.values()) {
      if (
        artifact.type === 'gdtAnnotation' &&
        !artifact.consumed &&
        artifact.definition
      ) {
        result.references.set(artifact.id, {
          type: 'annotation',
          annotation_id: artifact.id,
        })
      }
    }
    return { ...result, state }
  } finally {
    engine.dispose()
  }
}
export function exportGeometry(
  oc: OpenCascadeInstance,
  engine: ReturnType<typeof createOcctEngine>
) {
  const entries = engine.visibleBodies
  const bodies = entries.map(([, body]) => body)
  const paths = engine.sketches
  if (!bodies.length && !engine.hasSketchGeometry)
    return new Error('No supported solid or sketch was produced')
  const { brep, groups } = collectBoundaries(bodies)
  const sketch = exportSketches(oc, paths, brep)
  if (sketch instanceof Error) return sketch
  const references = sketch.references
  for (const path of paths)
    for (const contour of path.contours)
      for (const segment_id of contour.segments)
        references.set(segment_id, {
          type: 'segment',
          segment_id,
          path_id: path.sketchId,
        })
  // A surface extrusion can reuse a profile segment's UUID for its boundary.
  // Resolve the body edge first when that UUID is picked.
  const edgeIds = new Map<string, string>()
  let volume: number | undefined
  for (const [parent_id, body] of entries) {
    if (body.volume !== undefined) volume = (volume ?? 0) + body.volume
    body.mesh.groups.forEach(({ info }, primitive_index) =>
      references.set(info.face_id, {
        type: 'face',
        face_id: info.face_id,
        ...(info.patternSourceFaceId && {
          source_face_id: info.patternSourceFaceId,
        }),
        topology_fallback: { parent_id, primitive_index },
      })
    )
    body.mesh.topology.brep.edges.forEach(({ extras }, primitive_index) => {
      const id = extras.KITTYCAD.uuid
      const reference = body.mesh.topology.references.get(id)
      if (reference)
        references.set(id, {
          ...reference,
          topology_fallback: { parent_id, primitive_index },
        })
    })
    for (const [key, id] of body.mesh.topology.ids) edgeIds.set(key, id)
  }
  return {
    volume,
    glb: exportModelGlb(bodies, groups, sketch),
    references,
    edgeIds,
  }
}
