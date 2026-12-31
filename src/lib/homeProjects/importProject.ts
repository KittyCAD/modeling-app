import { posix } from '@chainner/node-path'
import { getProjectArchiveEntrypointPath } from '@src/lib/cloudProjects/runtime/archive'
import {
  isSafeProjectArchivePath,
  PROJECT_ARCHIVE_LIMITS,
  readProjectZip,
  unwrapProjectZip,
} from '@src/lib/cloudProjects/runtime/archiveContents'
import {
  CLOUD_DIRECTORIES_FILE,
  decodeCloudDirectories,
  encodeCloudDirectories,
} from '@src/lib/cloudProjects/runtime/directories'
import { isExcludedProjectPath } from '@src/lib/cloudProjects/runtime/paths'
import { PROJECT_SETTINGS_FILE_NAME } from '@src/lib/constants'
import { isPrivateProjectPath } from '@src/lib/fileSystem/projectPath'
import { readDroppedDirectoryEntries } from '@src/lib/fileSystem/readDroppedDirectoryEntries'
import {
  createGitignoreStackFromFiles,
  type GitignoreStackEntry,
  isPathIgnoredByGitignore,
} from '@src/lib/gitignore'
import { readProjectMetadataFromToml } from '@src/lib/projectTomlMetadata'

export const IMPORT_PROJECT_COMMAND = {
  groupId: 'projects',
  name: 'Import project',
} as const

export type ProjectImportSource =
  | { kind: 'folder'; name: string; files: readonly File[] }
  | { kind: 'directory-entry'; name: string; entry: FileSystemDirectoryEntry }
  | { kind: 'zip'; name: string; file: File }

export function projectImportSourceFromZip(
  file: File
): ProjectImportSource | undefined {
  if (/\.zip$/i.test(file.name)) return { kind: 'zip', name: file.name, file }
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
    if (
      isExcludedProjectPath(entry.name) ||
      isPrivateProjectPath(entry.fullPath)
    )
      continue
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
  const entries =
    source.kind === 'folder'
      ? source.files.map((file) => ({
          relativePath: file.webkitRelativePath.startsWith(`${source.name}/`)
            ? file.webkitRelativePath.slice(source.name.length + 1)
            : '',
          file,
        }))
      : walkDroppedProject(source.entry, source.entry.fullPath)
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

export function readProjectImport(source: ProjectImportSource) {
  return readImport(source, false)
}

export function readCloudProjectImport(source: ProjectImportSource) {
  return readImport(source, true)
}

async function readImport(source: ProjectImportSource, cloud: boolean) {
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
  // Only cloud ZIP restores can recreate empty folders. Rebuild the manifest
  // from validated paths instead of copying the reserved file into a library.
  const manifest =
    cloud &&
    source.kind === 'zip' &&
    contents.find(({ relativePath }) => relativePath === CLOUD_DIRECTORIES_FILE)
  const directories = manifest
    ? decodeCloudDirectories(manifest.data).filter(
        (path) => !isExcludedProjectPath(path)
      )
    : []
  if (files.length + directories.length > PROJECT_ARCHIVE_LIMITS.maxEntries)
    return new Error('Project archive exceeds the file count limit.')

  const paths = new Set<string>()
  let hasKcl = false
  for (const { relativePath } of files) {
    paths.add(relativePath)
    if (relativePath.toLowerCase().endsWith('.kcl')) hasKcl = true
  }
  paths.add(PROJECT_SETTINGS_FILE_NAME)
  if (directories.some((path) => paths.has(path)))
    return new Error(
      'Project files contain a file and folder with the same path.'
    )
  for (const relativePath of [...paths, ...directories]) {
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
  if (directories.length)
    files.push({
      relativePath: CLOUD_DIRECTORIES_FILE,
      data: encodeCloudDirectories(directories),
    })

  const toml = files.find(
    ({ relativePath }) => relativePath === PROJECT_SETTINGS_FILE_NAME
  )
  const metadata = toml
    ? readProjectMetadataFromToml(new TextDecoder().decode(toml.data))
    : undefined
  if (metadata instanceof Error) return metadata
  const entrypointFilePath = hasKcl
    ? getProjectArchiveEntrypointPath(files)
    : undefined
  if (
    !entrypointFilePath &&
    (cloud ||
      metadata?.defaultWorkspace !== 'playground' ||
      !paths.has('play/game.ts'))
  ) {
    return new Error('The project must contain a KCL file.')
  }
  return {
    title:
      metadata?.title ??
      (source.kind === 'zip' ? source.name.slice(0, -4) : source.name),
    files,
    entrypointFilePath: entrypointFilePath ?? '',
  }
}
