import {
  PROJECT_ENTRYPOINT,
  PROJECT_SETTINGS_FILE_NAME,
} from '@src/lib/constants'
import { readProjectTomlMetadata, isPathNotFoundError } from '@src/lib/desktop'
import type { KnownProjects } from '@src/lib/knownProjects/knownProjects'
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

interface Listing {
  fileOperations: FileOperationsRegistryService
  projectDirectoryPath: string
  signal?: AbortSignal
  onProgress?: (projects: DirectoryProjectSummary[]) => void
  onProjectStatFailures?: (failure: { error: unknown; count: number }) => void
}

/** Only the explicit Find Projects action may enumerate the library root. */
export async function readProjectsFromProjectDirectory(input: Listing) {
  const { fileOperations, projectDirectoryPath } = input
  const names = await fileOperations.readDirectory(projectDirectoryPath)
  const paths = names
    .filter((name) => !name.startsWith('.'))
    .map((name) => fsZds.join(projectDirectoryPath, name))
  return summaries(input, paths, 'discover')
}

export async function readKnownProjects(
  input: Listing & { known: Pick<KnownProjects, 'inDirectory'> }
) {
  const rows = await input.known.inDirectory(input.projectDirectoryPath)
  return summaries(
    input,
    rows
      .map((row) => row.address.path)
      .filter((path) =>
        getRelativePathIfContained(input.projectDirectoryPath, path)
      ),
    'known'
  )
}

async function summaries(
  { fileOperations, signal, onProgress, onProjectStatFailures }: Listing,
  paths: readonly string[],
  mode: 'known' | 'discover'
) {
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

  const entries: ProjectDirectoryEntry[] = []
  let firstProjectStatFailure: unknown
  let projectStatFailureCount = 0

  for (const projectPath of paths) {
    if (signal?.aborted) return projects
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
        name: fsZds.basename(projectPath),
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
    if (!readWriteAccess && mode === 'discover') continue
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
          else if (!metadata && mode === 'discover') continue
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
