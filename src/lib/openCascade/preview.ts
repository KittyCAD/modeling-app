import {
  renderSnapshot,
  type SnapshotView,
} from '@src/lib/openCascade/snapshot'
import { exportSketches } from '@src/lib/openCascade/sketchExport'
import { executeIsolatedKcl } from '@src/lib/kcl/execution/isolated'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { createOcctEngine } from '@src/lib/openCascade/engine'
import type { OpenCascadeInstance } from 'replicad-opencascadejs'

export async function previewKcl(
  source: string,
  oc: OpenCascadeInstance,
  configuration: string,
  onReady: () => void,
  wasm?: ModuleType,
  options?: {
    views?: SnapshotView[]
    entrypoint?: string
    imports?: Record<string, string>
  }
) {
  const engine = createOcctEngine(oc, new AbortController().signal)
  try {
    const { status, diagnostics } = await executeIsolatedKcl(
      source,
      engine,
      configuration,
      onReady,
      wasm,
      options
    )
    if (status === 'error') return { status, diagnostics }
    const bodies = engine.visibleBodies.map(([, body]) => body)
    if (!bodies.length && !engine.hasSketchGeometry)
      return {
        status: 'error',
        diagnostics: [...diagnostics, 'No visible geometry produced'],
      }
    let jpeg: string | undefined
    if (options?.views) {
      const sketches = exportSketches(oc, engine.sketches)
      if (sketches instanceof Error)
        return { status: 'error', diagnostics: [sketches.message] }
      try {
        jpeg = await renderSnapshot(bodies, sketches, options.views)
      } catch (error) {
        return {
          status: 'error',
          diagnostics: [
            error instanceof Error ? error.message : 'Snapshot failed',
          ],
        }
      }
    }
    return {
      jpeg,
      status: 'success',
      diagnostics,
      geometry: {
        bodies: bodies.length,
        faces: bodies.reduce((sum, b) => sum + b.mesh.groups.length, 0),
        edges: bodies.reduce(
          (sum, b) => sum + b.mesh.topology.brep.edges.length,
          0
        ),
        volumeMm3:
          bodies.length && bodies.every((b) => b.volume !== undefined)
            ? bodies.reduce((sum, b) => sum + (b.volume ?? 0), 0)
            : undefined,
      },
    }
  } finally {
    engine.dispose()
  }
}
