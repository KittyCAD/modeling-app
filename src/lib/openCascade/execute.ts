import { exportSketches } from '@src/lib/openCascade/sketchExport'
import { exportModelGlb } from '@src/lib/openCascade/glb'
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
    return result instanceof Error ? result : { ...result, state }
  } finally {
    engine.dispose()
  }
}
export function exportGeometry(
  oc: OpenCascadeInstance,
  engine: ReturnType<typeof createOcctEngine>
) {
  const solid = engine.solid
  const paths = engine.sketches
  if (!solid && !engine.hasSketchGeometry)
    return new Error('No supported solid or sketch was produced')
  const sketch = exportSketches(oc, paths, solid?.mesh.topology.brep)
  if (sketch instanceof Error) return sketch
  const references = sketch.references
  const parent_id = engine.bodyId
  solid?.mesh.groups.forEach(({ info }, primitive_index) => {
    references.set(info.face_id, {
      type: 'face',
      face_id: info.face_id,
      topology_fallback: parent_id ? { parent_id, primitive_index } : undefined,
    })
  })
  for (const path of paths)
    for (const contour of path.contours)
      for (const segment_id of contour.segments)
        references.set(segment_id, {
          type: 'segment',
          segment_id,
          path_id: path.sketchId,
        })
  for (const [id, reference] of solid?.mesh.topology.references ?? [])
    references.set(id, reference)
  return {
    volume: solid?.volume,
    glb: exportModelGlb(solid, sketch),
    references,
    edgeIds: solid?.mesh.topology.ids ?? new Map<string, string>(),
  }
}
