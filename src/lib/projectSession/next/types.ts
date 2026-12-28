import type {
  CloudProjectAddress,
  ProjectAddress,
} from '@src/lib/projectSession/address'
import type { FileEntry } from '@src/lib/project'
import type { ProjectLibraryOwnership } from '@src/lib/projectLibraryOwnership'

/** A project root is always a directory, including when it has no files. */
export interface ProjectDirectory extends FileEntry {
  children: FileEntry[]
}

/** Observable project data; storage operations and editors live in the session. */
export type Project = (
  | {
      /** Cloud API identity stays separate from the filesystem mount path. Absent for local projects. */
      storage?: CloudProjectAddress
      version?: never
    }
  | {
      storage?: never
      /** A revision keeps its original address even when mounted in a temporary directory. */
      version: {
        origin: ProjectAddress
        versionId: string
        canOpenWorkingCopy?: boolean
        label: string
        caseSensitive: boolean
        signal: AbortSignal
      }
    }
) & {
  contents: ProjectDirectory
  metadata: {
    title: string
    /** Project-relative initial editor source, when configured in project.toml. */
    defaultFile?: string
    /** The manifest declares project-scoped settings. */
    hasSettings?: true
    /** Absent when opened outside configured libraries. */
    library?: ProjectLibraryOwnership
    /** Observed platform grant, not a promise that future writes will succeed. */
    readWriteAccess: boolean
  }
}

export function projectOrigin(project: Project): ProjectAddress {
  return (
    project.version?.origin ??
    project.storage ?? { type: 'local', path: project.contents.path }
  )
}
export function cloudProjectId(project: Project) {
  const origin = projectOrigin(project)
  return origin.type === 'cloud' ? origin.projectId : undefined
}

/** The mount serving the files can differ from the project's original location. */
export function projectMount(project: Project) {
  if (project.version)
    return {
      caseSensitive: project.version.caseSensitive,
      watchLocalDirectory: false,
    }
  return {
    caseSensitive: !!project.storage,
    watchLocalDirectory: !project.storage,
  }
}
