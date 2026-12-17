import type { CloudApiConfig } from '@src/lib/cloudProjects/runtime/types'
import { posix } from '@chainner/node-path'
import { v4 } from 'uuid'
import { prepareProjectTomlForDuplication } from '@src/lib/projectTomlMetadata'
import { isErr } from '@src/lib/trap'
import { getCloudFailureContext } from '@src/lib/cloudProjects/runtime/failureContext'
import type { App } from '@src/lib/app'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import {
  isExcludedProjectPath,
  normalizeProjectPath,
  normalizeRelativePath,
} from '@src/lib/cloudProjects/runtime/paths'
import { isFactoryPartFile, type FactoryPart } from '@src/lib/factory/jobs'

export async function localFiles(app: App, root: string) {
  const { walkProjectFiles } = await import(
    '@src/lib/projectSession/projectFiles'
  )
  const models: string[] = [],
    pdfs: string[] = []
  await walkProjectFiles(
    app.registry.required(fileOperationsService),
    root,
    (_, path) => {
      if (isFactoryPartFile(path)) models.push(path)
      if (/\.pdf$/i.test(path)) pdfs.push(path)
    },
    {
      exclude: isExcludedProjectPath,
      normalize: normalizeRelativePath,
      skipSymlinks: true,
    }
  )
  return { models, pdfs }
}

export type CopyDestination = { id: string; name: string }

export async function copyDestinations(
  config: CloudApiConfig,
  orgId: string
): Promise<CopyDestination[]> {
  const { listRemoteProjectLibraries } = await import(
    '@src/lib/cloudProjects/runtime/api'
  )
  const libraries = await listRemoteProjectLibraries(config)
  return libraries
    .filter(
      (library) =>
        library.org_id === orgId && (library.source ?? 'zds') === 'zds'
    )
    .map(({ id, name }) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
}

export async function saveLocalCopy(
  app: App,
  root: string,
  config: CloudApiConfig,
  orgId: string | undefined,
  parts: readonly FactoryPart[],
  isCurrent: () => boolean,
  destination?: CopyDestination
): Promise<{ id: string; version: string } | { uncertain: true } | undefined> {
  if (!isCurrent()) return
  const library =
    orgId && destination
      ? (await copyDestinations(config, orgId)).find(
          (item) => item.id === destination.id && item.name === destination.name
        )
      : undefined
  if (orgId && !library)
    return Promise.reject(new Error('Choose a current organization library.'))
  if (!isCurrent()) return

  const { collectProjectFilesForUpload } = await import(
    '@src/lib/projectSession/projectFiles'
  )
  const { createRemoteProject, CloudApiError } = await import(
    '@src/lib/cloudProjects/runtime/api'
  )
  const { withUpdatedProjectTomlInArchiveFiles } = await import(
    '@src/lib/cloudProjects/runtime/archive'
  )
  const files = await collectProjectFilesForUpload({
    fileOperations: app.registry.required(fileOperationsService),
    projectRoot: root,
  })
  const paths = new Set(files.map((file) => file.relativePath))
  if (
    !parts.length ||
    parts.some(
      (part) =>
        !paths.has(part.path) ||
        part.supporting_files?.some((file) => !paths.has(file.path))
    )
  ) {
    return Promise.reject(new Error('Refresh to select the saved files again.'))
  }

  const title = posix.basename(normalizeProjectPath(root))
  const copy = withUpdatedProjectTomlInArchiveFiles(files, (contents) =>
    prepareProjectTomlForDuplication(contents, title, v4())
  )
  if (isErr(copy)) return Promise.reject(copy)
  const target = library
    ? 'organization library "' + library.name + '"'
    : 'personal Zoo Cloud library'
  if (
    !isCurrent() ||
    !globalThis.confirm(
      'Save a copy of this project to Zoo Cloud and submit one job?\n\n' +
        'Zoo Cloud will copy all ' +
        files.length +
        ' saved project files to your ' +
        target +
        ', including files you did not select for Factory. Unsaved edits are excluded. Your local project stays here.'
    )
  )
    return
  if (!isCurrent()) return

  try {
    const saved = await createRemoteProject(config, title, copy, {
      libraryId: library?.id,
    })
    if (
      !saved.id ||
      !saved.revision ||
      !saved.access?.can_edit ||
      saved.access.scope !== (orgId ? 'organization' : 'personal') ||
      (saved.access.organization_id ?? undefined) !== orgId ||
      (library && saved.library_id !== library.id)
    )
      return { uncertain: true }
    return { id: saved.id, version: String(saved.revision) }
  } catch (error) {
    if (
      getCloudFailureContext(error)?.stage === 'archive' ||
      (error instanceof CloudApiError &&
        error.status >= 400 &&
        error.status < 500 &&
        error.status !== 408)
    ) {
      return Promise.reject(error)
    }
    return { uncertain: true }
  }
}
