import type { ConnectionManager } from '@src/lib/engineConnection'
import type RustContext from '@src/lib/rustContext'

/** Plane IDs change when the scene is rebuilt. Resolve them at the time of the command. */
export function planeVisibility(
  rustContext: Pick<RustContext, 'defaultPlanes'>,
  engineCommandManager: Pick<ConnectionManager, 'setObjectsHidden'>
) {
  function planes(hidden: boolean) {
    const p = rustContext.defaultPlanes
    if (!p) return Promise.resolve()
    const ids = [p.xy, p.yz, p.xz]
    return engineCommandManager.setObjectsHidden(
      new Map(ids.map((id) => [id, hidden]))
    )
  }

  return { showPlanes: () => planes(false), hidePlanes: () => planes(true) }
}
