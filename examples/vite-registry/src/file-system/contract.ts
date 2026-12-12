import { service } from '../core/architecture.ts'

export type EntryKind = 'file' | 'folder'
export type RelativePath = readonly string[]
export interface Entry { readonly name: string; readonly kind: EntryKind }

export interface ReadableFileSystem {
  list(path: RelativePath, signal: AbortSignal): Promise<readonly Entry[]>
  read(path: RelativePath, maxBytes: number, signal: AbortSignal): Promise<Uint8Array>
  createEntry?(path: RelativePath, kind: EntryKind, signal: AbortSignal): Promise<void>
  replaceText?(path: RelativePath, expected: string, text: string, signal: AbortSignal): Promise<void>
}

interface ResourceBase {
  readonly id: string
  readonly name: string
  readonly path: RelativePath
  readonly fs: ReadableFileSystem
  readonly origin?: 'zoo-cloud'
}

export type FolderResource = ResourceBase & { readonly kind: 'folder'; readonly projectTomlPath?: RelativePath; readonly projectRoot?: FolderResource }
export type FileResource = ResourceBase & {
  readonly kind: 'file'
  readonly mediaType?: string
  readonly folder?: FolderResource
}
export type Resource = FolderResource | FileResource

export interface FileSystemService {
  file(file: File): FileResource
  folder(files: readonly File[]): FolderResource | undefined
  pickFiles?(win: Window): Promise<readonly FileResource[]> | undefined
  pickFolder?(win: Window): Promise<FolderResource> | undefined
}

export interface FileOperations {
  list(folder: FolderResource, path: RelativePath, signal: AbortSignal): Promise<readonly Entry[]>
  child(folder: FolderResource, entry: Entry): Resource
  readText(resource: Resource, path: RelativePath, signal: AbortSignal): Promise<string>
}

export const fileSystemService = service<FileSystemService>('File system')
export const fileOperationsService = service<FileOperations>('File operations')

export function checkedPath(path: RelativePath) {
  for (const segment of path) {
    if (!segment || segment === '.' || segment === '..' || /[/\\:\0]/.test(segment)) {
      throw new Error('Expected a path relative to the opened resource.')
    }
  }
  return path
}

export class FileTooLarge extends Error {
  constructor() { super('This file is too large for a workspace preview or matcher.') }
}
