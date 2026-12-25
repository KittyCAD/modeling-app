import { isCodeTheSame } from '@src/lib/codeEditor'
import fsZds from '@src/lib/fs-zds'
import type { KclSceneResource } from '@src/lib/kcl/scene/open'
import {
  SceneExecutionEvents,
  type SceneExecutionDoneDetail,
} from '@src/lib/kcl/scene/execution'
import { resolveProjectEntrypoint } from '@src/lib/projectSession/next/fileTree'
import type { Project } from '@src/lib/projectSession/next/types'
import type { ProjectStorage } from '@src/lib/projectSession/storage'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import { createProjectThumbnail } from '@src/lib/screenshot'

export interface ProjectThumbnailState {
  last?: { path: string; code: string }
}

/**
 * Update the project card after the entrypoint runs successfully. Running
 * another file or hitting a KCL error leaves the last preview in place.
 */
export function trackProjectThumbnail(
  scene: KclSceneResource,
  project: () => Project,
  source: () => { path: string | undefined; code: string; adopted: boolean },
  files: FileOperationsRegistryService,
  storage: (root: string) => ProjectStorage | undefined,
  state: ProjectThumbnailState
) {
  const { runtime, localHost } = scene
  let cancel: (() => void) | undefined
  function completed(event: Event) {
    cancel?.()
    if (localHost) localHost.captureThumbnail = undefined
    const detail = (event as CustomEvent<SceneExecutionDoneDetail>).detail
    const opening = project()
    const { contents, metadata, storage: address } = opening
    const root = contents.path
    const selected = source()
    if (
      !detail.successful ||
      detail.hasErrors ||
      detail.isInterrupted ||
      !metadata.readWriteAccess
    )
      return
    const path = resolveProjectEntrypoint(opening)?.path
    if (!path || selected.path !== path) return
    const rendered = runtime.sources.peek()
    if (!rendered || fsZds.join(rendered.src) !== path) return
    const bytes = rendered.files.get(path)
    if (!bytes) return
    const code = new TextDecoder().decode(bytes)
    if (!isCodeTheSame(code, selected.code)) return
    if (selected.adopted) {
      state.last = { path, code }
      return
    }
    if (state.last?.path === path && isCodeTheSame(state.last.code, code))
      return

    const target = storage(root)
    // If the project's storage provider is unavailable, a local write
    // could put the thumbnail in the wrong place.
    if (address && !target) return
    const revision = runtime.executionRevision.peek()
    // Encoding the PNG takes time. Check again before writing in case
    // another run started, the Editor switched files, or write access changed.
    const current = () => {
      const live = source()
      const liveProject = project()
      return (
        runtime.executionRevision.peek() === revision &&
        !runtime.executing.peek() &&
        live.path === path &&
        !live.adopted &&
        isCodeTheSame(code, live.code) &&
        liveProject.contents.path === root &&
        liveProject.metadata.readWriteAccess &&
        resolveProjectEntrypoint(liveProject)?.path === path &&
        (target?.writeAvailability.peek().writable ?? true)
      )
    }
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
        onWrite: (status) => {
          state.last = status === 'written' ? { path, code } : undefined
        },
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
