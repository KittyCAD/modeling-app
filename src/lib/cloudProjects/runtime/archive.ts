import type { ProjectLibraryInitialProject } from '@src/lib/projectLibraries'
import { posix as archivePaths } from '@chainner/node-path'
import { withCloudFailureContext } from '@src/lib/cloudProjects/runtime/failureContext'
import { normalizeRelativePath } from '@src/lib/cloudProjects/runtime/paths'
import type {
  ProjectArchiveFile,
  ProjectUploadBody,
  ProjectUploadPublicationMetadata,
  Revision,
} from '@src/lib/cloudProjects/runtime/types'
import {
  PROJECT_ARTIFACTS_DIRECTORY,
  PROJECT_ENTRYPOINT,
  PROJECT_SETTINGS_FILE_NAME,
} from '@src/lib/constants'
import {
  getProjectDefaultFileFromProjectTomlContents,
  getProjectTitleFromProjectTomlContents,
  setProjectTitleInProjectTomlContents,
  setProjectDefaultFileInProjectTomlContents,
} from '@src/lib/projectTomlMetadata'
import {
  firstExistingProjectFile,
  readProjectZip,
} from '@src/lib/cloudProjects/runtime/archiveContents'

type PrepareProjectFilesForCloudUploadOptions = {
  fallbackTitle?: string
  libraryId?: string
  expectedRevision?: Revision
  entrypointPath?: string
  projectTomlPath?: string
  publicationMetadata?: ProjectUploadPublicationMetadata
  deletedPaths?: string[]
}

export function prepareProjectFilesForCloudUpload(
  projectPath: string,
  files: ProjectArchiveFile[],
  options: PrepareProjectFilesForCloudUploadOptions = {}
) {
  const normalizedFiles = normalizeProjectArchiveFiles(files)
  const entrypointPath = getUploadEntrypointPath(
    normalizedFiles,
    options.entrypointPath
  )
  const manifest = getUploadProjectToml(
    normalizedFiles,
    options.projectTomlPath
  )
  const projectTitle =
    getProjectTitleFromProjectTomlContents(
      new TextDecoder().decode(manifest.data)
    ) ||
    options.fallbackTitle ||
    archivePaths.basename(
      projectPath.replaceAll('\\', '/').replace(/\/+$/g, '')
    )
  const publicationMetadata = options.publicationMetadata
  const body: ProjectUploadBody = {
    title: projectTitle || 'project',
    description: publicationMetadata?.description ?? '',
    category_ids: publicationMetadata?.category_ids ?? [],
    entrypoint_path: entrypointPath,
    project_toml_path: manifest.relativePath,
  }
  if (options.libraryId) body.library_id = options.libraryId
  if (options.expectedRevision) {
    body.expected_revision = options.expectedRevision
  }
  if (options.deletedPaths?.length) {
    body.deleted_paths = Array.from(
      new Set(options.deletedPaths.map(normalizeRelativePath))
    ).sort()
  }

  return {
    body,
    files: normalizedFiles,
  }
}

export function withoutProjectArtifacts(files: readonly ProjectArchiveFile[]) {
  return files.filter(
    ({ relativePath }) =>
      !relativePath.startsWith(`${PROJECT_ARTIFACTS_DIRECTORY}/`)
  )
}

export function normalizeProjectArchiveFiles(files: ProjectArchiveFile[]) {
  return files.map((file) => {
    const relativePath = normalizeRelativePath(file.relativePath)
    return {
      ...file,
      relativePath,
      data: file.data,
    }
  })
}

function getUploadProjectToml(
  files: ProjectArchiveFile[],
  preferredPath = PROJECT_SETTINGS_FILE_NAME
) {
  const configuredPath = normalizeRelativePath(preferredPath)
  const projectTomlFile = files.find(
    (file) => file.relativePath === configuredPath
  )
  if (projectTomlFile) {
    return projectTomlFile
  }

  // eslint-disable-next-line suggest-no-throw/suggest-no-throw
  throw new Error('Cloud project uploads require an existing project.toml.')
}

export function getProjectArchiveEntrypointPath(
  files: ProjectArchiveFile[],
  preferredEntrypointPath?: string
) {
  const filePaths = new Set(files.map((file) => file.relativePath))
  return (
    firstExistingProjectFile(
      filePaths,
      preferredEntrypointPath
        ? normalizeRelativePath(preferredEntrypointPath)
        : undefined
    ) ??
    firstExistingProjectFile(
      filePaths,
      getProjectTomlDefaultFile(files),
      PROJECT_ENTRYPOINT
    ) ??
    files
      .map((file) => file.relativePath)
      .filter((path) => archivePaths.extname(path).toLowerCase() === '.kcl')
      .toSorted((a, b) => a.localeCompare(b))[0]
  )
}

function getUploadEntrypointPath(
  files: ProjectArchiveFile[],
  preferredEntrypointPath?: string
) {
  const entrypointPath = getProjectArchiveEntrypointPath(
    files,
    preferredEntrypointPath
  )
  if (entrypointPath) {
    return entrypointPath
  }

  // eslint-disable-next-line suggest-no-throw/suggest-no-throw
  throw new Error('Cloud sync needs at least one KCL file to upload a project.')
}

export function getProjectTomlDefaultFile(files: ProjectArchiveFile[]) {
  const projectTomlFile = files.find(
    (file) => file.relativePath === PROJECT_SETTINGS_FILE_NAME
  )
  if (!projectTomlFile) {
    return undefined
  }

  return getProjectDefaultFileFromProjectTomlContents(
    new TextDecoder().decode(projectTomlFile.data)
  )
}

/** Reopening a cloud project reads its default from project.toml, independent of upload order. */
export function importedProjectArchive(project: ProjectLibraryInitialProject) {
  return withUpdatedProjectTomlInArchiveFiles(
    project.files.map(({ requestedFileName, requestedData }) => ({
      relativePath: requestedFileName,
      data: requestedData,
    })),
    (contents) =>
      setProjectDefaultFileInProjectTomlContents(
        contents,
        project.entrypointFilePath
      )
  )
}

export function withProjectTitleInArchiveFiles(
  files: ProjectArchiveFile[],
  title?: string
) {
  if (!title?.trim()) {
    return files
  }

  return withUpdatedProjectTomlInArchiveFiles(files, (contents) =>
    setProjectTitleInProjectTomlContents(contents, title)
  )
}

export function withUpdatedProjectTomlInArchiveFiles(
  files: ProjectArchiveFile[],
  update: (contents: string) => string
): ProjectArchiveFile[]
export function withUpdatedProjectTomlInArchiveFiles(
  files: ProjectArchiveFile[],
  update: (contents: string) => string | Error
): ProjectArchiveFile[] | Error
export function withUpdatedProjectTomlInArchiveFiles(
  files: ProjectArchiveFile[],
  update: (contents: string) => string | Error
) {
  const nextFiles = [...files]
  const projectTomlFileIndex = nextFiles.findIndex(
    (file) => file.relativePath === PROJECT_SETTINGS_FILE_NAME
  )
  const existingProjectToml =
    projectTomlFileIndex === -1
      ? ''
      : new TextDecoder().decode(nextFiles[projectTomlFileIndex].data)
  const nextProjectToml = update(existingProjectToml)
  if (nextProjectToml instanceof Error) {
    return nextProjectToml
  }
  const nextProjectTomlFile = {
    relativePath: PROJECT_SETTINGS_FILE_NAME,
    data: new TextEncoder().encode(nextProjectToml),
  }

  if (projectTomlFileIndex === -1) {
    nextFiles.push(nextProjectTomlFile)
  } else {
    nextFiles[projectTomlFileIndex] = nextProjectTomlFile
  }

  return nextFiles
}

export function toArrayBuffer(data: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(data.byteLength)
  copy.set(data)
  return copy.buffer
}

export async function parseProjectArchive(archive: ArrayBuffer) {
  return withCloudFailureContext(
    { stage: 'archive', point: 'parse-project-archive' },
    async () =>
      (await readProjectZip(archive)).map((file) => ({
        ...file,
        relativePath: normalizeRelativePath(file.relativePath),
      }))
  )
}
