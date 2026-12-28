import {
  PROJECT_ENTRYPOINT,
  PROJECT_SETTINGS_FILE_NAME,
} from '@src/lib/constants'
import {
  readProjectTomlMetadata,
  isPathNotFoundError,
  mkdirOrNOOP,
} from '@src/lib/desktop'
import type { FileStat } from '@src/lib/fileSystem/fileOperations'
import { getRelativePathIfContained } from '@src/lib/paths'
import fsZds from '@src/lib/fs-zds'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'

const PROJECT_FOLDER_PROGRESS_CHUNK_SIZE = 12

/** A library row knows its storage path and identity before the project is opened.
 * Entry resolution, file counts and edit times require the actual project tree. */
export interface DirectoryProjectSummary {
  /** Directory mtime approximates recency without walking descendants. */
  modified?: number
  name: string
  path: string
  defaultFile?: string
  title?: string
  projectId?: string
  cloudProjectId?: string
  readWriteAccess: boolean
}

type ProjectDirectoryEntry = {
  name: string
  path: string
  modified: number
}

function sortProjectDirectoryEntriesByModifiedDesc(
  entries: ProjectDirectoryEntry[]
) {
  return entries.toSorted(
    (a, b) => b.modified - a.modified || a.name.localeCompare(b.name)
  )
}

/** List projects in one directory library without changing their storage paths. */
export async function readProjectsFromProjectDirectory({
  fileOperations,
  projectDirectoryPath,
  signal,
  onProgress,
  onProjectStatFailures,
}: {
  fileOperations: FileOperationsRegistryService
  projectDirectoryPath: string
  signal?: AbortSignal
  onProgress?: (projects: DirectoryProjectSummary[]) => void
  onProjectStatFailures?: (failure: { error: unknown; count: number }) => void
}) {
  const projects: DirectoryProjectSummary[] = []

  const sendProgress = (folders: DirectoryProjectSummary[]) => {
    if (signal?.aborted) {
      return
    }
    onProgress?.(folders)
  }

  // Probe fixed paths only. Never enumerate a candidate or follow its
  // configured entrypoint while browsing an arbitrary library root.
  async function isFile(path: string) {
    try {
      return (await fileOperations.stat(path)).kind === 'file'
    } catch (error) {
      if (!isPathNotFoundError(error)) return Promise.reject(error)
      return false
    }
  }

  await mkdirOrNOOP(fileOperations, projectDirectoryPath)
  const entries: ProjectDirectoryEntry[] = []
  let firstProjectStatFailure: unknown
  let projectStatFailureCount = 0

  // Gotcha: readdir will list folders even without read/write access to the
  // parent directory path. Each candidate still needs to be stat/read checked.
  for (const entry of await fileOperations.readDirectory(
    projectDirectoryPath
  )) {
    if (signal?.aborted) {
      return projects
    }
    if (entry.startsWith('.')) {
      continue
    }

    const projectPath = fsZds.join(projectDirectoryPath, entry)
    let stat: FileStat
    try {
      stat = await fileOperations.stat(projectPath)
    } catch (error) {
      if (!isPathNotFoundError(error)) {
        if (projectStatFailureCount === 0) firstProjectStatFailure = error
        projectStatFailureCount++
      }
      continue
    }
    if (stat.kind === 'directory') {
      entries.push({
        name: entry,
        path: projectPath,
        modified: stat.modifiedAt,
      })
    }
  }

  for (const entry of sortProjectDirectoryEntriesByModifiedDesc(entries)) {
    if (signal?.aborted) {
      return projects
    }

    const readWriteAccess = await fileOperations
      .canReadWrite(entry.path)
      .catch(() => false)
    let metadata
    let defaultFile: string | undefined
    if (readWriteAccess) {
      try {
        const manifest = fsZds.join(entry.path, PROJECT_SETTINGS_FILE_NAME)
        if (await isFile(manifest)) {
          metadata = await readProjectTomlMetadata(fileOperations, entry.path)
        }
        if (metadata?.defaultFile) {
          const configured = fsZds.resolve(entry.path, metadata.defaultFile)
          if (getRelativePathIfContained(entry.path, configured))
            defaultFile = configured
        }
        if (!defaultFile) {
          const main = fsZds.join(entry.path, PROJECT_ENTRYPOINT)
          if (await isFile(main)) defaultFile = main
          else if (!metadata) continue
        }
      } catch (error) {
        if (projectStatFailureCount === 0) firstProjectStatFailure = error
        projectStatFailureCount++
        continue
      }
    }
    if (signal?.aborted) return projects
    projects.push({
      name: entry.name,
      modified: entry.modified,
      path: entry.path,
      readWriteAccess,
      defaultFile,
      title: metadata?.title,
      projectId: metadata?.projectId,
      cloudProjectId: metadata?.cloudProjectId,
    })
    if (
      projects.length === 1 ||
      projects.length % PROJECT_FOLDER_PROGRESS_CHUNK_SIZE === 0
    ) {
      sendProgress([...projects])
    }
  }

  if (projectStatFailureCount > 0) {
    onProjectStatFailures?.({
      error: firstProjectStatFailure,
      count: projectStatFailureCount,
    })
  }
  sendProgress(projects)
  return projects
}
