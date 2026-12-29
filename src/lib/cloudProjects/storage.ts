import { CLOUD_DIRECTORIES_FILE } from '@src/lib/cloudProjects/runtime/directories'
import { computed } from '@preact/signals-core'
import type { ReadonlySignal } from '@preact/signals-core'
import type { CloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import type {
  ProjectStorage,
  ProjectWriteAvailability,
} from '@src/lib/projectSession/storage'
import { getContainedRelativePath } from '@src/lib/fileSystem/pathContainment'
import type { IZooDesignStudioFS } from '@src/lib/fs-zds/interface'

/** Resolves cloud paths once and keeps all operations bound to that project's identity. */
export function createCloudProjectStorageProvider(
  cloud: CloudStorageService,
  paths: Pick<IZooDesignStudioFS, 'resolve' | 'relative' | 'sep' | 'join'>,
  offline: ReadonlySignal<boolean>
) {
  const bindings = new Map<string, ProjectStorage>()
  return (path: string): ProjectStorage | undefined => {
    if (
      getContainedRelativePath(paths, cloud.root, path) === undefined ||
      paths.resolve(path) === paths.resolve(cloud.root)
    )
      return
    const id = cloud.idFor(path)
    const root = paths.join(cloud.root, id)
    const existing = bindings.get(id)
    if (existing) return existing
    const readOnly = computed(() => {
      void cloud.saves.value
      return cloud.isReadOnlyProject(id)
    })
    const binding: ProjectStorage = {
      root,
      readOnly,
      writeAvailability: computed<ProjectWriteAvailability>(() =>
        offline.value
          ? { writable: false, reason: 'Offline. Cloud project is view-only.' }
          : readOnly.value
            ? { writable: false, reason: 'View-only project.' }
            : { writable: true }
      ),
      savedRevision: () => cloud.savedRevision(id),
      saveState: computed(() => cloud.saves.value.get(id)),
      externalChanges: 'snapshot',
      removeWithHistory: async (path) => {
        const snapshot = await cloud.deletePathWithRevision(path)
        return {
          undo: () => cloud.restoreDeletedPath(snapshot),
          redo: () => cloud.redoPathDeletion(snapshot),
        }
      },
      createMissingEntrypoint: false,
      watch: (path, _key, onEvent) =>
        cloud.subscribe((changes) => {
          for (const change of changes)
            if (
              getContainedRelativePath(paths, path, change.path) !== undefined
            )
              onEvent(change.eventType, change.path)
        }),
      validateImport: (files) => {
        if (
          files.some(
            ({ relativePath }) =>
              relativePath === CLOUD_DIRECTORIES_FILE ||
              relativePath.startsWith(CLOUD_DIRECTORIES_FILE + '/')
          )
        )
          return new Error(
            `${CLOUD_DIRECTORIES_FILE} is reserved for project folders. Rename it before importing.`
          )
        return cloud.validateImportSize(id, files)
      },
      batch: cloud.batch,
      refresh: (isCurrent) => cloud.checkForUpdates(id, isCurrent),
      retry: () => cloud.retry(id),
      editorChanged: (path) => cloud.editorChanged(path),
      writeThumbnail: (bytes) => cloud.stageThumbnail(root, bytes),
    }
    bindings.set(id, binding)
    return binding
  }
}
