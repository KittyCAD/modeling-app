import type { CloudProjectAddress } from '@src/lib/projectSession/address'
import type { FileEntry } from '@src/lib/project'
import type { ProjectLibraryOwnership } from '@src/lib/projectLibraryOwnership'

/** A project root is always a directory, including when it has no files. */
export interface ProjectDirectory extends FileEntry {
  children: FileEntry[]
}

/** Observable project data; storage operations and editors live in the session. */
export interface Project {
  /** Cloud API identity stays separate from the filesystem mount path. Absent for local projects. */
  storage?: CloudProjectAddress
  /** A fixed snapshot has no live cloud storage to poll or autosave. */
  version?: {
    projectId: string
    versionId: string
    canOpenWorkingCopy?: boolean
  }
  contents: ProjectDirectory
  metadata: {
    title: string
    /** Project-relative initial editor source, when configured in project.toml. */
    defaultFile?: string
    /** Absent when opened outside configured libraries. */
    library?: ProjectLibraryOwnership
    /** Observed platform grant, not a promise that future writes will succeed. */
    readWriteAccess: boolean
  }
}
