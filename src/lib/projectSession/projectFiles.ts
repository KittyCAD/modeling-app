import type { ExecState } from '@src/lang/wasm'
import {
  isExcludedProjectPath,
  normalizeRelativePath as normalizeUploadRelativePath,
} from '@src/lib/cloudProjects/runtime/paths'
import type { ProjectArchiveFile } from '@src/lib/cloudProjects/runtime/types'
import { FILE_EXT } from '@src/lib/constants'
import { FileNotFound } from '@src/lib/fileSystem/fileOperations'
import { getContainedRelativePath } from '@src/lib/fileSystem/pathContainment'
import {
  assertProjectPathWithoutSymlinks,
  isPrivateProjectPath,
} from '@src/lib/fileSystem/projectPath'
import fsZds from '@src/lib/fs-zds'
import {
  appendGitignoreForDirectoryWithFs,
  createInitialGitignoreStackWithFs,
  fileOperationsGitignoreFs,
  type GitignoreFs,
  type GitignoreStackEntry,
  isPathIgnoredByGitignore,
} from '@src/lib/gitignore'
import type { Project } from '@src/lib/project'
import { isErr } from '@src/lib/trap'
import type { FileMeta } from '@src/lib/types'
import { isNonNullable } from '@src/lib/utils'
import { ZOOKEEPER_PROJECT_SIZE_WARNING_BYTES } from '@src/lib/zookeeper/constants'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import toast from 'react-hot-toast'

export class ProjectFileWalkLimitError extends Error {}

export async function walkProjectFiles(
  fileOperations: FileOperationsRegistryService,
  projectRoot: string,
  visit: (path: string, relativePath: string) => void | Promise<void>,
  options: {
    exclude?: (path: string) => boolean
    normalize?: (path: string) => string
    skipMissing?: boolean
    includeIgnored?: boolean
    gitignoreFs?: GitignoreFs
    maxDepth?: number
    maxEntries?: number
    skipSymlinks?: boolean
  } = {}
) {
  await assertProjectPathWithoutSymlinks(
    fileOperations,
    projectRoot,
    projectRoot
  )
  const gitignoreFs =
    options.gitignoreFs ?? fileOperationsGitignoreFs(fileOperations)
  const normalize = options.normalize ?? normalizeRelativePath
  let visitedEntries = 0
  const walk = async (
    directory: string,
    stack: GitignoreStackEntry[],
    depth: number
  ) => {
    for (const entry of await fileOperations.readDirectory(directory)) {
      visitedEntries += 1
      if (
        options.maxEntries !== undefined &&
        visitedEntries > options.maxEntries
      ) {
        return Promise.reject(
          new ProjectFileWalkLimitError('Project has too many entries.')
        )
      }
      if (options.exclude?.(entry)) {
        continue
      }
      if (options.maxDepth !== undefined && depth + 1 > options.maxDepth) {
        continue
      }
      const path = fsZds.join(directory, entry)
      const relativePath = normalize(fsZds.relative(projectRoot, path))
      if (isPrivateProjectPath(relativePath)) continue
      let isDirectory: boolean
      try {
        const stat = await fileOperations.stat(path, {
          followSymlinks: false,
        })
        if (stat.kind === 'symlink') {
          if (options.skipSymlinks) {
            continue
          }
          return Promise.reject(
            new Error('Project files cannot traverse symbolic links.')
          )
        }
        isDirectory = stat.kind === 'directory'
      } catch (error) {
        if (options.skipMissing && error instanceof FileNotFound) {
          continue
        }
        return Promise.reject(error)
      }
      if (
        !options.includeIgnored &&
        isPathIgnoredByGitignore(stack, relativePath, isDirectory)
      ) {
        continue
      }
      if (isDirectory) {
        if (options.maxDepth !== undefined && depth + 1 >= options.maxDepth) {
          continue
        }
        await walk(
          path,
          await appendGitignoreForDirectoryWithFs(
            gitignoreFs,
            stack,
            path,
            projectRoot
          ),
          depth + 1
        )
      } else {
        await visit(path, relativePath)
      }
    }
  }
  await walk(
    projectRoot,
    await createInitialGitignoreStackWithFs(gitignoreFs, projectRoot),
    0
  )
}

/**
 * Collects files from `projectRoot` for a cloud upload archive. The walk uses
 * coordinated reads, skips internal metadata and version-control paths,
 * respects `.gitignore` rules, and returns normalized files in stable order.
 */
export async function collectProjectFilesForUpload({
  fileOperations,
  projectRoot,
  includeIgnored = false,
}: {
  fileOperations: FileOperationsRegistryService
  projectRoot: string
  includeIgnored?: boolean
}) {
  const files: ProjectArchiveFile[] = []
  await walkProjectFiles(
    fileOperations,
    projectRoot,
    async (path, relativePath) => {
      files.push({
        relativePath,
        data: Uint8Array.from(await fileOperations.readFile(path)),
      })
    },
    {
      exclude: isExcludedProjectPath,
      normalize: normalizeUploadRelativePath,
      includeIgnored,
    }
  )
  return files.sort((a, b) => a.relativePath.localeCompare(b.relativePath))
}

/** Clone every user file and overlay unsaved buffers inside the source project. */
export async function collectProjectFilesForClone({
  fileOperations,
  projectRoot,
  editorFiles = [],
}: {
  fileOperations: FileOperationsRegistryService
  projectRoot: string
  editorFiles?: readonly { path: string; contents: string }[]
}) {
  const files = await collectProjectFilesForUpload({
    fileOperations,
    projectRoot,
    includeIgnored: true,
  })
  const byPath = new Map(files.map((file) => [file.relativePath, file]))
  for (const editor of editorFiles) {
    const relative = getContainedRelativePath(
      { relative: fsZds.relative, sep: fsZds.sep },
      projectRoot,
      editor.path
    )
    if (!relative || isExcludedProjectPath(relative)) {
      continue
    }
    const relativePath = normalizeUploadRelativePath(relative)
    byPath.set(relativePath, {
      relativePath,
      data: new TextEncoder().encode(editor.contents),
    })
  }
  return [...byPath.values()]
}

export const normalizeKCLFileDeletePath = (filePath: string) =>
  filePath.replaceAll('\\', '/')

const normalizeRelativePath = (filePath: string) => filePath.replace(/\\/g, '/')

const normalizePathForComparison = (filePath: string) => {
  const normalized = normalizeRelativePath(fsZds.resolve(filePath))
  return fsZds.sep === '\\' ? normalized.toLowerCase() : normalized
}

export const collectProjectFiles = async (args: {
  fileOperations: FileOperationsRegistryService
  selectedFileContents: string
  fileNames: ExecState['filenames']
  projectContext?: Project
  selectedFilePath?: string
  warnIfProjectExceeds64Mb?: boolean
  skipUnreadableFiles?: boolean
  kclOnly?: boolean
  exclude?: (relativePath: string) => boolean
}) => {
  let projectFiles: FileMeta[] = [
    {
      type: 'kcl',
      relPath: 'main.kcl',
      absPath: 'main.kcl',
      fileContents: args.selectedFileContents,
      execStateFileNamesIndex: 0,
    },
  ]
  let basePath = ''
  if (args.projectContext) {
    // Use the entire project directory as the basePath for prompt to edit, do not use relative subdir paths
    basePath = args.projectContext?.path
    const execStateNameToIndexMap: { [fileName: string]: number } = {}
    const setExecStateFileIndex = (fileName: string, index: number) => {
      const normalizedFileName = normalizeRelativePath(fileName)
      execStateNameToIndexMap[fileName] = index
      execStateNameToIndexMap[normalizedFileName] = index
      execStateNameToIndexMap[normalizePathForComparison(fileName)] = index

      const projectRelativePath = normalizeRelativePath(
        fsZds.relative(basePath, fileName) ?? ''
      )
      if (projectRelativePath && !projectRelativePath.startsWith('..')) {
        execStateNameToIndexMap[projectRelativePath] = index
      }
    }
    Object.entries(args.fileNames).forEach(([index, val]) => {
      if (val?.type === 'Local') {
        setExecStateFileIndex(val.value, Number(index))
      }
    })
    const selectedAbsolutePath = args.selectedFilePath
      ? normalizePathForComparison(args.selectedFilePath)
      : undefined
    const selectedRelativePath = args.selectedFilePath
      ? normalizeRelativePath(
          fsZds.relative(basePath, args.selectedFilePath) ?? ''
        )
      : undefined
    const isSelectedFilePath = (absolutePath: string) => {
      if (!args.selectedFilePath) {
        return false
      }

      return (
        normalizePathForComparison(absolutePath) === selectedAbsolutePath ||
        normalizeRelativePath(fsZds.relative(basePath, absolutePath) ?? '') ===
          selectedRelativePath
      )
    }
    const execStateFileIndexForKclFile = (
      absolutePathToFileNameWithExtension: string,
      fileNameWithExtension: string
    ) =>
      execStateNameToIndexMap[absolutePathToFileNameWithExtension] ??
      execStateNameToIndexMap[
        normalizePathForComparison(absolutePathToFileNameWithExtension)
      ] ??
      execStateNameToIndexMap[fileNameWithExtension] ??
      (isSelectedFilePath(absolutePathToFileNameWithExtension) ? 0 : undefined)
    const filePromises: Promise<FileMeta | null>[] = []
    let uploadSize = 0
    const pushFilePromise = (absolutePathToFileNameWithExtension: string) => {
      if (
        args.kclOnly &&
        fsZds.extname(absolutePathToFileNameWithExtension) !== FILE_EXT
      )
        return
      // Normalize to forward slashes: this becomes the FileMeta.relPath that is
      // sent to the ML/Zookeeper service as the `current_files` keys and the
      // `source_ranges` file paths. On Windows fsZds.relative yields backslash
      // separators, which the Linux server rejects as invalid file names.
      const fileNameWithExtension = normalizeRelativePath(
        fsZds.relative(basePath, absolutePathToFileNameWithExtension) ?? ''
      )

      if (args.exclude?.(fileNameWithExtension)) return

      filePromises.push(
        Promise.resolve()
          .then(() =>
            isSelectedFilePath(absolutePathToFileNameWithExtension)
              ? new TextEncoder().encode(args.selectedFileContents)
              : args.fileOperations.readFile(
                  absolutePathToFileNameWithExtension
                )
          )
          .then((file): FileMeta => {
            uploadSize += file.byteLength
            const decoder = new TextDecoder('utf-8')
            const fileType = fsZds.extname(absolutePathToFileNameWithExtension)
            if (fileType === FILE_EXT) {
              return {
                type: 'kcl',
                absPath: absolutePathToFileNameWithExtension,
                relPath: fileNameWithExtension,
                fileContents: decoder.decode(file),
                execStateFileNamesIndex: execStateFileIndexForKclFile(
                  absolutePathToFileNameWithExtension,
                  fileNameWithExtension
                ),
              }
            }
            const blob = new Blob([new Uint8Array(file)], {
              type: 'application/octet-stream',
            })
            return {
              type: 'other',
              relPath: fileNameWithExtension,
              data: blob,
            }
          })
          .catch((e) => {
            console.error('error reading file', e)
            if (args.skipUnreadableFiles === false) {
              return Promise.reject(isErr(e) ? e : new Error(String(e)))
            }
            return null
          })
      )
    }

    await walkProjectFiles(args.fileOperations, basePath, pushFilePromise, {
      skipMissing: args.skipUnreadableFiles !== false,
    })
    projectFiles = (await Promise.all(filePromises)).filter(isNonNullable)
    if (
      args.warnIfProjectExceeds64Mb !== false &&
      uploadSize > ZOOKEEPER_PROJECT_SIZE_WARNING_BYTES
    ) {
      toast.error(
        'Your project exceeds 64Mb, this will slow down Zookeeper.\nPlease remove any unnecessary files.'
      )
    }
  }

  return projectFiles
}
