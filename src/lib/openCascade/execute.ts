import { createOcctEngine } from '@src/lib/openCascade/engine'
import { executeWithModelingEngine } from '@src/lib/kcl/execution/runtime'
import type { KclSourceSnapshot } from '@src/lib/kcl/execution/sources'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { OpenCascadeInstance } from 'replicad-opencascadejs'

export async function measureWithOpenCascade(
  snapshot: KclSourceSnapshot,
  wasm: Promise<ModuleType>,
  oc: OpenCascadeInstance,
  configuration: object,
  signal: AbortSignal
) {
  signal.throwIfAborted()
  const engine = createOcctEngine(oc, signal)
  await executeWithModelingEngine(snapshot, wasm, engine, configuration)
  signal.throwIfAborted()
  const volume = engine.volumes[0]
  return volume === undefined
    ? new Error('No supported solid was produced')
    : { volume }
}
