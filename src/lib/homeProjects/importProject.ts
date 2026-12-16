import { posix } from '@chainner/node-path'
import { getProjectArchiveEntrypointPath } from '@src/lib/cloudProjects/runtime/archive'
import {
  isSafeProjectArchivePath,
  PROJECT_ARCHIVE_LIMITS,
  readProjectZip,
  unwrapProjectZip,
} from '@src/lib/cloudProjects/runtime/archiveContents'
import { CLOUD_DIRECTORIES_FILE } from '@src/lib/cloudProjects/runtime/directories'
import { isExcludedProjectPath } from '@src/lib/cloudProjects/runtime/paths'
import { PROJECT_SETTINGS_FILE_NAME } from '@src/lib/constants'
import { readDroppedDirectoryEntries } from '@src/lib/fileSystem/readDroppedDirectoryEntries'
import {
  createGitignoreStackFromFiles,
  type GitignoreStackEntry,
  isPathIgnoredByGitignore,
} from '@src/lib/gitignore'
import { webSafePathSplit } from '@src/lib/pathUtils'
import { readProjectMetadataFromToml } from '@src/lib/projectTomlMetadata'

export const IMPORT_PROJECT_COMMAND = {
  groupId: 'projects',
  name: 'Import project',
} as const

export type ProjectImportSource =
  | { kind: 'folder'; name: string; files: readonly File[]; rootPath?: string }
  | { kind: 'directory-entry'; name: string; entry: FileSystemDirectoryEntry }
  | { kind: 'zip'; name: string; file: File }

function projectImportSourceFromZip(
  file: File
): ProjectImportSource | undefined {
  if (/\.zip$/i.test(file.name)) return { kind: 'zip', name: file.name, file }
}

export interface ProjectImportLocation {
  folder: Extract<ProjectImportSource, { kind: 'folder' }>
  entries: ProjectImportSource[]
}

export function projectImportLocationFromFiles(
  files: readonly File[]
): ProjectImportLocation | undefined {
  const [name] = webSafePathSplit(files[0]?.webkitRelativePath ?? '')
  if (!name) return undefined

  const folders = new Map<string, File[]>()
  const entries: ProjectImportSource[] = []
  for (const file of files) {
    const [root, entryName, child] = webSafePathSplit(file.webkitRelativePath)
    if (root !== name || !entryName || isExcludedProjectPath(entryName)) {
      continue
    }
    if (child !== undefined) {
      const folderFiles = folders.get(entryName)
      if (folderFiles) folderFiles.push(file)
      else folders.set(entryName, [file])
    } else {
      const source = projectImportSourceFromZip(file)
      if (source) entries.push(source)
    }
  }
  for (const [folderName, folderFiles] of folders) {
    entries.push({
      kind: 'folder',
      name: folderName,
      rootPath: posix.join(name, folderName),
      files: folderFiles,
    })
  }
  entries.sort((a, b) => a.name.localeCompare(b.name))
  return { folder: { kind: 'folder', name, files }, entries }
}

export function projectImportSourceFromDrop(
  dataTransfer: DataTransfer
): ProjectImportSource | Error {
  const items = Array.from(dataTransfer.items).filter(
    (item) => item.kind === 'file'
  )
  if (items.length === 1) {
    const entry = items[0].webkitGetAsEntry?.()
    if (entry?.isDirectory) {
      return {
        kind: 'directory-entry',
        name: entry.name,
        entry: entry as FileSystemDirectoryEntry,
      }
    }
  }
  if (items.length <= 1 && dataTransfer.files.length === 1) {
    const source = projectImportSourceFromZip(dataTransfer.files[0])
    if (source) return source
  }
  return new Error('Drop one project folder or ZIP archive at a time.')
}

async function* walkDroppedProject(
  directory: FileSystemDirectoryEntry,
  root: string
): AsyncGenerator<{ relativePath: string; file: File }> {
  for await (const entry of readDroppedDirectoryEntries(directory)) {
    if (isExcludedProjectPath(entry.name)) continue
    if (entry.isDirectory) {
      yield* walkDroppedProject(entry as FileSystemDirectoryEntry, root)
    } else if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) =>
        (entry as FileSystemFileEntry).file(resolve, reject)
      )
      yield { relativePath: entry.fullPath.slice(root.length + 1), file }
    }
  }
}

async function readProjectFolder(
  source: Exclude<ProjectImportSource, { kind: 'zip' }>
) {
  const rootPath =
    source.kind === 'folder'
      ? (source.rootPath ?? source.name)
      : source.entry.fullPath
  const entries =
    source.kind === 'folder'
      ? source.files.map((file) => ({
          relativePath: file.webkitRelativePath.startsWith(`${rootPath}/`)
            ? file.webkitRelativePath.slice(rootPath.length + 1)
            : '',
          file,
        }))
      : walkDroppedProject(source.entry, rootPath)
  const filesByPath = new Map<string, File>()
  for await (const { relativePath, file } of entries) {
    if (isExcludedProjectPath(relativePath)) continue
    if (
      !isSafeProjectArchivePath(relativePath) ||
      filesByPath.has(relativePath)
    ) {
      return new Error('Project folder contains an invalid or duplicate path.')
    }
    filesByPath.set(relativePath, file)
  }

  const directoryRules = new Map<string, GitignoreStackEntry[] | null>()
  async function rulesFor(
    directory: string
  ): Promise<GitignoreStackEntry[] | null> {
    const cached = directoryRules.get(directory)
    if (cached !== undefined) return cached
    const parentRules =
      directory === '.' ? [] : await rulesFor(posix.dirname(directory))
    if (
      !parentRules ||
      (directory !== '.' &&
        isPathIgnoredByGitignore(parentRules, directory, true))
    ) {
      directoryRules.set(directory, null)
      return null
    }

    const relativePath = posix.join(directory, '.gitignore')
    const rulesFile = filesByPath.get(relativePath)
    if (rulesFile && rulesFile.size > PROJECT_ARCHIVE_LIMITS.maxBytes) {
      return Promise.reject(new Error('Project folder exceeds the size limit.'))
    }
    const rules = rulesFile
      ? [
          ...parentRules,
          ...createGitignoreStackFromFiles([
            { relativePath, contents: await rulesFile.text() },
          ]),
        ]
      : parentRules
    directoryRules.set(directory, rules)
    return rules
  }

  const files: { relativePath: string; data: Uint8Array<ArrayBuffer> }[] = []
  let bytes = 0
  for (const [relativePath, file] of filesByPath) {
    const rules = await rulesFor(posix.dirname(relativePath))
    if (!rules || isPathIgnoredByGitignore(rules, relativePath, false)) continue
    bytes += file.size
    if (
      bytes > PROJECT_ARCHIVE_LIMITS.maxBytes ||
      files.length >= PROJECT_ARCHIVE_LIMITS.maxEntries
    ) {
      return new Error('Project folder exceeds the size or file count limit.')
    }
    files.push({ relativePath, data: new Uint8Array(await file.arrayBuffer()) })
  }
  return files
}

async function readImportZip(file: File) {
  if (file.size > PROJECT_ARCHIVE_LIMITS.maxBytes) {
    return new Error('Project archive exceeds the size limit.')
  }
  const files = (await readProjectZip(await file.arrayBuffer())).filter(
    ({ relativePath }) => !isExcludedProjectPath(relativePath)
  )
  return unwrapProjectZip(files).files
}

export async function readProjectImport(source: ProjectImportSource) {
  const contents =
    source.kind === 'zip'
      ? await readImportZip(source.file)
      : await readProjectFolder(source)
  if (contents instanceof Error) return contents
  const files = contents.filter(
    ({ relativePath }) =>
      relativePath !== CLOUD_DIRECTORIES_FILE &&
      !relativePath.startsWith(`${CLOUD_DIRECTORIES_FILE}/`)
  )
  const paths = new Set(files.map(({ relativePath }) => relativePath))
  paths.add(PROJECT_SETTINGS_FILE_NAME)
  for (const { relativePath } of files) {
    if (!isSafeProjectArchivePath(relativePath)) {
      return new Error('Project files contain an invalid path.')
    }
    for (
      let parent = posix.dirname(relativePath);
      parent !== '.';
      parent = posix.dirname(parent)
    ) {
      if (paths.has(parent)) {
        return new Error(
          'Project files contain a file and folder with the same path.'
        )
      }
    }
  }
  const toml = files.find(
    ({ relativePath }) => relativePath === PROJECT_SETTINGS_FILE_NAME
  )
  const metadata = toml
    ? readProjectMetadataFromToml(new TextDecoder().decode(toml.data))
    : undefined
  if (metadata instanceof Error) return metadata
  const entrypointFilePath = getProjectArchiveEntrypointPath(files)
  if (!entrypointFilePath) {
    return new Error('The project must contain a KCL file.')
  }
  return {
    title:
      metadata?.title ??
      (source.kind === 'zip' ? source.name.slice(0, -4) : source.name),
    files,
    entrypointFilePath,
  }
}
