import type { CloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import type { ProjectLibrarySetting } from '@src/lib/projectLibraries'
import { getProjectLibraryOwnership } from '@src/lib/projectLibraryOwnership'
import type {
  LocalProjectAddress,
  CloudProjectAddress,
} from '@src/lib/projectSession/address'
import type { Project as NextProject } from '@src/lib/projectSession/next/types'
import { readProject } from '@src/lib/projectSession/next/utils'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'

/** Resolve a working tree and its permissions independently of route selection. */
export async function readWorkingProject(
  source:
    | LocalProjectAddress
    | (CloudProjectAddress & { cloud: CloudStorageService }),
  fileOperations: FileOperationsRegistryService,
  libraries: readonly ProjectLibrarySetting[],
  signal: AbortSignal,
  ownsServices: () => boolean
) {
  const path =
    source.type === 'cloud'
      ? await source.cloud.openProject(source.projectId)
      : source.path
  signal.throwIfAborted()
  if (!ownsServices()) return
  const library = await getProjectLibraryOwnership(libraries, path)
  signal.throwIfAborted()
  if (!ownsServices()) return
  const loadedProject = await readProject(fileOperations, path, {
    signal,
    library,
  })
  signal.throwIfAborted()
  if (!ownsServices()) return
  const project: NextProject =
    source.type === 'cloud'
      ? {
          ...loadedProject,
          storage: { type: 'cloud', projectId: source.projectId },
          metadata: {
            ...loadedProject.metadata,
            readWriteAccess:
              loadedProject.metadata.readWriteAccess &&
              !source.cloud.isReadOnlyProject(source.projectId),
            title:
              source.cloud.projects
                .peek()
                .find((item) => item.id === source.projectId)?.title ||
              loadedProject.metadata.title,
          },
        }
      : loadedProject
  return project
}
