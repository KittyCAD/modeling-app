import { PROJECT_ENTRYPOINT } from '@src/lib/constants'
import fsZds from '@src/lib/fs-zds'
import type { KclSceneResource } from '@src/lib/kcl/scene/open'
import {
  SceneExecutionEvents,
  type SceneExecutionDoneDetail,
} from '@src/lib/kcl/scene/execution'
import type { Project } from '@src/lib/projectSession/next/types'
import type { ProjectStorage } from '@src/lib/projectSession/storage'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import { createProjectThumbnail } from '@src/lib/screenshot'

/**
 * Update the project card after the entrypoint runs successfully. Running
 * another file or hitting a KCL error leaves the last preview in place.
 */
export function trackProjectThumbnail(
  scene: KclSceneResource,
  project: () => Project,
  source: () => string | undefined,
  files: FileOperationsRegistryService,
  storage: (root: string) => ProjectStorage | undefined
) {
  const { runtime, localHost } = scene
  let cancel: (() => void) | undefined
  function completed(event: Event) {
    cancel?.()
    if (localHost) localHost.captureThumbnail = undefined
    const detail = (event as CustomEvent<SceneExecutionDoneDetail>).detail
    const { contents, metadata, storage: address } = project()
    const root = contents.path
    const path = fsZds.join(root, metadata.defaultFile || PROJECT_ENTRYPOINT)
    if (
      !detail.successful ||
      detail.hasErrors ||
      detail.isInterrupted ||
      !metadata.readWriteAccess ||
      source() !== path
    )
      return
    const target = storage(root)
    // If the project's storage provider is unavailable, a local write
    // could put the thumbnail in the wrong place.
    if (address && !target) return
    const revision = runtime.executionRevision.peek()
    // Encoding the PNG takes time. Check again before writing in case
    // another run started, the Editor switched files, or write access changed.
    const current = () =>
      runtime.executionRevision.peek() === revision &&
      !runtime.executing.peek() &&
      source() === path &&
      project().contents.path === root &&
      project().metadata.readWriteAccess &&
      (target?.writeAvailability.peek().writable ?? true)
    const capture = (
      frame: HTMLCanvasElement | (() => Promise<string | null>)
    ) => {
      cancel = createProjectThumbnail({
        fileOperations: files,
        projectDirectoryWithoutEndingSlash: root,
        source: frame,
        isCurrent: current,
        writeThumbnail: target
          ? (_, bytes) => target.writeThumbnail(bytes)
          : undefined,
      })
    }
    // The local renderer draws the new model after execution finishes.
    // Wait for that frame so the preview shows the new geometry.
    if (localHost) {
      localHost.captureThumbnail = (canvas) => {
        if (canvas && current()) capture(canvas)
      }
    } else if (scene.snapshotForThumbnail) {
      capture(scene.snapshotForThumbnail)
    }
  }
  runtime.events.addEventListener(SceneExecutionEvents.ExecutionDone, completed)
  return () => {
    runtime.events.removeEventListener(
      SceneExecutionEvents.ExecutionDone,
      completed
    )
    if (localHost) localHost.captureThumbnail = undefined
    cancel?.()
  }
}
