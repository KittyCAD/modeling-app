import { projectBuffersAreSaved } from '@src/lib/projectSession/projectBuffersAreSaved'
import { effect } from '@preact/signals-core'
import type { CloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import type { ProjectSessionService } from '@src/registry/contracts/projectSession'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type { RouterRegistryService } from '@src/registry/contracts/router'
import type { ZDSProject } from '@src/lib/projectSession'
import { PATHS } from '@src/lib/paths'
import { reportRejection } from '@src/lib/trap'
import {
  projectIsVisible,
  watchProjectUpdates,
} from '@src/lib/cloudProjects/watchProjectUpdates'
import {
  activeTextFileSignal,
  openActiveTextFile,
  clearActiveTextFile,
} from '@src/lib/activeTextFile'
import { zookeeperPromptRunningSignal } from '@src/lib/zookeeper/zookeeperPromptState'
import { CloudApiError } from '@src/lib/cloudProjects/runtime/api'

/** Keep the current opening in sync without replacing unsaved local edits. */
export function watchCloudProject({
  cloud,
  session,
  project,
  id,
  fileOperations,
  router,
}: {
  cloud: CloudStorageService
  session: ProjectSessionService
  project: ZDSProject
  id: string
  fileOperations: FileOperationsRegistryService
  router: RouterRegistryService
}) {
  let active = true
  const isCurrent = () => active && session.project.peek() === project
  const canApply = () =>
    isCurrent() &&
    projectIsVisible() &&
    !zookeeperPromptRunningSignal.peek() &&
    projectBuffersAreSaved(project)
  let snapshotGeneration = 0
  let snapshotRefresh = Promise.resolve()
  const refreshSnapshot = async (isSnapshotCurrent: () => boolean) => {
    if (!isSnapshotCurrent()) return
    await project.reloadFilesFromStorage(isSnapshotCurrent)
    if (!isSnapshotCurrent()) return
    const editorPath = project.executingPath
    const text = activeTextFileSignal.peek()
    const selectedPath = text?.path ?? editorPath
    const stillSelected = () =>
      isSnapshotCurrent() &&
      project.executingPath === editorPath &&
      activeTextFileSignal.peek() === text
    if (selectedPath && !(await fileOperations.exists(selectedPath))) {
      const entrypoint = project.projectIORefSignal.peek().default_file
      const exists = await fileOperations.exists(entrypoint)
      if (stillSelected() && exists) {
        clearActiveTextFile()
        await session.openFile(entrypoint, {
          projectPath: project.path,
        })
      }
    } else if (text && stillSelected()) {
      await openActiveTextFile(fileOperations, text.path)
    }
  }
  let deferred = false
  const updates = watchProjectUpdates({
    cloud,
    id,
    check: async (signal) => {
      const update = await cloud.checkForUpdates(
        id,
        () => {
          // A newer revision can arrive while a prompt still owns the editor.
          if (zookeeperPromptRunningSignal.peek()) deferred = true
          return canApply()
        },
        signal
      )
      if (update.refreshed) {
        const generation = ++snapshotGeneration
        const isSnapshotCurrent = () =>
          generation === snapshotGeneration && canApply()
        // Rust snapshot rebuilding can take much longer than a metadata poll.
        // Keep downloads responsive, serialize rebuilds, and skip superseded ones.
        snapshotRefresh = snapshotRefresh
          .then(() => refreshSnapshot(isSnapshotCurrent))
          .catch(reportRejection)
      }
    },
    onError: (error) => {
      if (error instanceof CloudApiError && error.status === 404 && canApply())
        void Promise.resolve(router.navigate(PATHS.HOME)).catch(reportRejection)
      else reportRejection(error)
    },
  })
  const stopPrompt = effect(() => {
    if (!zookeeperPromptRunningSignal.value && deferred) {
      deferred = false
      updates.checkNow()
    }
  })
  return {
    invalidate: updates.invalidate,
    dispose() {
      active = false
      stopPrompt()
      updates.dispose()
    },
  }
}
