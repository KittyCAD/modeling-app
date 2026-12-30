import type { ExecState } from '@src/lang/wasm'
import type { KclSourceSnapshot } from '@src/lib/kcl/execution/sources'
import type {
  KclGeometryResource,
  KclSceneResource,
} from '@src/lib/kcl/scene/open'

/** Data readers can retain these results after the producing scene closes. */
export interface KclEvaluation {
  readonly model: ExecState
  readonly sources: KclSourceSnapshot
}

/** Pin native operations to this scene and execution, even if another view
 * evaluates identical files. Recheck before delivering asynchronous output. */
export function trackLiveEvaluation(
  scene: KclGeometryResource | KclSceneResource,
  model: ExecState,
  ownsScene: () => boolean
) {
  const { runtime } = scene
  const revision = runtime.executionRevision.peek()
  return () =>
    ownsScene() &&
    scene.isConnected() &&
    (scene.presentation === 'geometry-only' ||
      !scene.machineInput?.isDraft?.()) &&
    !runtime.executing.value &&
    !runtime.failed.value &&
    runtime.state.value === model &&
    runtime.executionRevision.value === revision
}
