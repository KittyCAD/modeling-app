import { posix } from '@chainner/node-path'
import { getProjectArchiveEntrypointPath } from '@src/lib/cloudProjects/runtime/archive'
import {
  isSafeProjectArchivePath,
  PROJECT_ARCHIVE_LIMITS,
  readProjectZip,
} from '@src/lib/cloudProjects/runtime/archiveContents'
import { CLOUD_DIRECTORIES_FILE } from '@src/lib/cloudProjects/runtime/directories'
import { isExcludedProjectPath } from '@src/lib/cloudProjects/runtime/paths'
import { PROJECT_SETTINGS_FILE_NAME } from '@src/lib/constants'
import {
  createGitignoreStackFromFiles,
  type GitignoreStackEntry,
  isPathIgnoredByGitignore,
} from '@src/lib/gitignore'
import { isDesktop } from '@src/lib/isDesktop'
import {
  CLOUD_PROJECT_LIBRARY_TYPE,
  DIRECTORY_PROJECT_LIBRARY_TYPE,
  type ProjectLibrary,
} from '@src/lib/projectLibraries'
import { readProjectMetadataFromToml } from '@src/lib/projectTomlMetadata'

export const IMPORT_PROJECT_COMMAND = {
  groupId: 'projects',
  name: 'Import project',
} as const

export function canImportProjectToLibrary(
  library: ProjectLibrary,
  canImportToCloud: boolean
) {
  return (
    !library.hiddenByDefault &&
    ((library.type === DIRECTORY_PROJECT_LIBRARY_TYPE && isDesktop()) ||
      (library.type === CLOUD_PROJECT_LIBRARY_TYPE && canImportToCloud))
  )
}

export type ProjectImportSource =
  | { kind: 'folder'; name: string; files: readonly File[] }
  | { kind: 'directory-entry'; name: string; entry: FileSystemDirectoryEntry }
  | { kind: 'zip'; name: string; file: File }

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
  const file = dataTransfer.files[0]
  if (
    items.length <= 1 &&
    dataTransfer.files.length === 1 &&
    /\.zip$/i.test(file.name)
  ) {
    return { kind: 'zip', name: file.name, file }
  }
  return new Error('Drop one project folder or ZIP archive at a time.')
}

async function* walkDroppedProject(
  directory: FileSystemDirectoryEntry,
  root: string,
  count: { visited: number }
): AsyncGenerator<{ relativePath: string; file: File }> {
  const reader = directory.createReader()
  while (true) {
    const entries = await new Promise<FileSystemEntry[]>((resolve, reject) =>
      reader.readEntries(resolve, reject)
    )
    if (entries.length === 0) return
    for (const entry of entries) {
      count.visited += 1
      if (count.visited > PROJECT_ARCHIVE_LIMITS.maxEntries) {
        // eslint-disable-next-line suggest-no-throw/suggest-no-throw
        throw new Error('Project folder exceeds the entry count limit.')
      }
      if (isExcludedProjectPath(entry.name)) continue
      if (entry.isDirectory) {
        yield* walkDroppedProject(
          entry as FileSystemDirectoryEntry,
          root,
          count
        )
      } else if (entry.isFile) {
        const file = await new Promise<File>((resolve, reject) =>
          (entry as FileSystemFileEntry).file(resolve, reject)
        )
        yield { relativePath: entry.fullPath.slice(root.length + 1), file }
      }
    }
  }
}

async function readProjectFolder(
  source: Exclude<ProjectImportSource, { kind: 'zip' }>
) {
  const entries =
    source.kind === 'folder'
      ? source.files.map((file) => ({
          relativePath: file.webkitRelativePath.startsWith(`${source.name}/`)
            ? file.webkitRelativePath.slice(source.name.length + 1)
            : '',
          file,
        }))
      : walkDroppedProject(source.entry, source.entry.fullPath, { visited: 0 })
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
  const files = await readProjectZip(await file.arrayBuffer())
  if (
    files.some(
      ({ relativePath }) => relativePath === PROJECT_SETTINGS_FILE_NAME
    )
  ) {
    return files
  }
  const roots = files
    .filter(
      ({ relativePath }) =>
        posix.basename(relativePath) === PROJECT_SETTINGS_FILE_NAME &&
        posix.dirname(posix.dirname(relativePath)) === '.'
    )
    .map(({ relativePath }) => posix.dirname(relativePath))
  if (roots.length !== 1) {
    return new Error(
      'ZIP archive must contain one project folder with project.toml.'
    )
  }
  const prefix = `${roots[0]}/`
  return files
    .filter(({ relativePath }) => relativePath.startsWith(prefix))
    .map(({ relativePath, data }) => ({
      relativePath: relativePath.slice(prefix.length),
      data,
    }))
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
      !relativePath.startsWith(`${CLOUD_DIRECTORIES_FILE}/`) &&
      !isExcludedProjectPath(relativePath)
  )
  const paths = new Set(files.map(({ relativePath }) => relativePath))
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
  if (!toml) return new Error('The project folder must contain project.toml.')
  const metadata = readProjectMetadataFromToml(
    new TextDecoder().decode(toml.data)
  )
  if (metadata instanceof Error) return metadata
  const entrypointFilePath = getProjectArchiveEntrypointPath(files)
  if (!entrypointFilePath) {
    return new Error('The project must contain a KCL file.')
  }
  return {
    title:
      metadata.title ??
      (source.kind === 'zip' ? source.name.slice(0, -4) : source.name),
    files,
    entrypointFilePath,
  }
}
