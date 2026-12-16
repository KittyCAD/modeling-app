import type { ExecState } from '@src/lang/wasm'
import { executeFacing } from '@src/lib/cam/facing'
import { createPlannerStore } from '@src/lib/cam/planner'

/** Geometry and selection belong to one render of one Area. Document executors
 * share text snapshots, so they cannot own the selected face or its UUIDs. */
export function createCamExecutor() {
  const store = createPlannerStore()
  return {
    ...store,
    requests(result: ExecState) {
      return Object.values(result.operations.map).flatMap((ops) =>
        ops.flatMap((op) =>
          op.type === 'StdLibCall' &&
          !op.isError &&
          op.facing?.motion === 'SCurve'
            ? [op.facing.faceId]
            : []
        )
      )
    },
    execute: executeFacing,
  }
}
export type CamExecutor = ReturnType<typeof createCamExecutor>
