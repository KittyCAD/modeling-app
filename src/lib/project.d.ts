import type { ProjectLibraryType } from '@src/lib/projectLibraries'

/**
 * The permissions of a file.
 */
export type FilePermission = 'read' | 'write' | 'execute'

/**
 * The type of a file.
 */
export type FileType = 'file' | 'directory' | 'symlink'

/**
 * Metadata about a file or directory.
 */
export type FileMetadata = {
  accessed: number | null
  created: number | null
  type: FileType | null
  size: number
  modified: number | null
  permission: FilePermission | null
}

/**
 * Information about a file or directory.
 */
export type FileEntry = {
  metadata?: FileMetadata | null
  /**
   * Absolute path
   * /home/kevin/Documents/zoo-design-studio-projects/level1/main.kcl
   * ignore the OS specific delimiters
   */
  path: string
  /**
   * Folder name or file name with extension
   * e.g. main.kcl or a-folder-name
   */
  name: string
  /**
   * children : [] is a folder
   * children : [FileEntry, ...] is a folder
   * children : null is a file
   */
  children: FileEntry[] | null
}

/**
 * Information about project.
 */
export type Project = {
  metadata: FileMetadata | null
  kcl_file_count: number
  /** A local Play world with no KCL files or implicit main.kcl. */
  playOnly?: boolean
  /** Project-level workspace to use when no file or workspace is requested. */
  defaultWorkspace?: string
  directory_count: number
  /**
   * Human-facing project title from project.toml.
   * This may differ from the local project directory name.
   */
  title?: string
  /**
   * Local project identity from project.toml settings metadata.
   */
  projectId?: string
  /**
   * Cloud project id when this local project is bound to a remote project.
   */
  cloudProjectId?: string
  /**
   * Cloud sync conflict metadata when this local project needs manual
   * resolution against a remote version.
   */
  cloudConflict?: unknown
  /**
   * Absolute path most likely to main.kcl within the project
   */
  default_file: string
  /**
   * Absolute path
   */
  path: string
  /**
   * Local root path for the configured library that owns this project.
   * Undefined when a project was opened outside configured project libraries.
   */
  libraryPath?: string
  /**
   * Type of the configured library that owns this project.
   */
  libraryType?: ProjectLibraryType
  /**
   * Folder name of the project
   */
  name: string
  /**
   * children : [] is a folder
   * children : [FileEntry, ...] is a folder
   * children : null is a file
   */
  children: FileEntry[] | null
  readWriteAccess: boolean
}

/** Metadata expected by legacy project consumers, without file trees or storage
 * operations. New project sessions adapt to this shape for legacy controllers.
 */
export type LegacyProjectMetadata = Pick<
  Project,
  'path' | 'name' | 'title' | 'default_file'
>
