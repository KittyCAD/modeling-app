import { exportPrismGlb } from '@src/lib/openCascade/glb'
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
  return solid
    ? {
        volume: solid.volume,
        glb: exportPrismGlb(solid),
        edgeReferences: solid.mesh.topology.references,
        edgeIds: solid.mesh.topology.ids,
        state,
      }
    : new Error('No supported solid was produced')
}
