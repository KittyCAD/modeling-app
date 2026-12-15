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
  const state = await executeWithModelingEngine(
    snapshot,
    wasm,
    engine,
    configuration
  )
  signal.throwIfAborted()
  const solid = engine.solid
  const paths = engine.sketches
  if (!solid && !engine.hasSketchGeometry)
    return new Error('No supported solid or sketch was produced')
  const sketch = exportSketches(oc, paths, solid?.mesh.topology.brep)
  if (sketch instanceof Error) return sketch
  const references = sketch.references
  for (const [id, reference] of solid?.mesh.topology.references ?? [])
    references.set(id, reference)
  return {
    volume: solid?.volume,
    glb: exportModelGlb(solid, sketch),
    references,
    edgeIds: solid?.mesh.topology.ids ?? new Map<string, string>(),
    state,
  }
}
