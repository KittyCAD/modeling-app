import { validateProjectUpload } from '@src/lib/cloudProjects/runtime/archiveContents'
import { collectApiPages } from '@src/lib/apiPagination'
import {
  ApiError,
  type Client,
  projects,
  type ProjectLibraryResponse,
  type ProjectLibraryScope,
  type RenameProjectLibraryRequest,
} from '@kittycad/lib'
import { createKCClient } from '@src/lib/kcClient'
import {
  CloudStorageError,
  withCloudFailureContext,
  withCloudFailureContextSync,
} from '@src/lib/cloudProjects/runtime/failureContext'
import {
  prepareProjectFilesForCloudUpload,
  toArrayBuffer,
} from '@src/lib/cloudProjects/runtime/archive'
import type {
  CloudApiConfig,
  ProjectArchiveFile,
  ProjectUploadPublicationMetadata,
  RemoteProject,
  RemoteProjectScene,
  RemoteProjectSummary,
  Revision,
} from '@src/lib/cloudProjects/runtime/types'
import { isArray } from '@src/lib/utils'
import { validate as isUuid } from 'uuid'

/** HTTP failure returned by the cloud API request boundary. */
export class CloudApiError extends CloudStorageError {
  status: number
  retryAfterMs?: number

  constructor(
    status: number,
    message: string,
    options: { retryAfterMs?: number } = {}
  ) {
    super({ stage: 'network', point: 'cloud-api-request' }, message)
    this.name = 'CloudApiError'
    this.status = status
    this.retryAfterMs = options.retryAfterMs
  }
}

async function cloudCall<T>(
  config: CloudApiConfig,
  call: (client: Client) => Promise<T>,
  requestOptions?: Parameters<typeof createKCClient>[2]
): Promise<T> {
  return withCloudFailureContext(
    { stage: 'network', point: 'cloud-api-request' },
    async () => {
      try {
        return await call(
          createKCClient(config.token, config.baseUrl, requestOptions)
        )
      } catch (error) {
        if (error instanceof ApiError) {
          return Promise.reject(
            new CloudApiError(error.status, error.message, {
              retryAfterMs: error.retryAfterMs,
            })
          )
        }
        return Promise.reject(error)
      }
    }
  )
}

function isRemoteProjectSummary(value: unknown): value is RemoteProjectSummary {
  return (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    typeof value.id === 'string' &&
    value.id.trim().length > 0
  )
}

export async function listRemoteProjects(
  config: CloudApiConfig,
  {
    signal,
    onPage,
  }: {
    signal?: AbortSignal
    onPage?: (projects: readonly RemoteProjectSummary[]) => void
  } = {}
): Promise<RemoteProjectSummary[]> {
  return cloudCall(
    config,
    async (client) => {
      const pager = projects.list_projects_pager({ client })
      const inventory: RemoteProjectSummary[] = []
      while (pager.hasNext()) {
        const page: unknown = await pager.next()
        if (!isArray(page) || !page.every(isRemoteProjectSummary)) {
          return Promise.reject(
            new CloudStorageError(
              { stage: 'network', point: 'parse-cloud-api-response' },
              'Invalid remote project list.'
            )
          )
        }
        inventory.push(...page)
        onPage?.(page)
      }
      return inventory
    },
    { signal }
  )
}

export function createRemoteProjectLibrary(
  config: CloudApiConfig,
  name: string,
  scope: ProjectLibraryScope
) {
  return cloudCall(config, (client) =>
    projects.create_project_library({
      client,
      body: { name: name.trim(), scope, source: 'zds' },
    })
  )
}

export function updateRemoteProjectLibraryDetails(
  config: CloudApiConfig,
  id: string,
  body: RenameProjectLibraryRequest
) {
  return cloudCall(config, (client) =>
    projects.rename_project_library({
      client,
      id,
      body,
    })
  )
}

export function deleteRemoteProjectLibrary(
  config: CloudApiConfig,
  id: string,
  expectedRevision: string
) {
  return cloudCall(config, (client) =>
    projects.delete_project_library({
      client,
      id,
      expected_revision: expectedRevision,
    })
  )
}

export async function listRemoteProjectLibraries(
  config: CloudApiConfig,
  signal?: AbortSignal
): Promise<ProjectLibraryResponse[]> {
  const libraries = await cloudCall(
    config,
    (client) =>
      collectApiPages(projects.list_project_libraries_pager({ client })),
    { signal }
  )
  if (
    !libraries.every(
      (library) =>
        library !== null &&
        typeof library === 'object' &&
        typeof library.id === 'string' &&
        library.id.trim().length > 0 &&
        typeof library.name === 'string' &&
        (library.source === undefined || typeof library.source === 'string')
    )
  )
    return Promise.reject(new Error('Invalid remote project library list.'))
  return [
    ...new Map(libraries.map((library) => [library.id, library])).values(),
  ]
}

type ProjectDetailOptions = {
  signal?: AbortSignal
  includeScene?: boolean
}

function projectDetailCall<T extends object>(
  config: CloudApiConfig,
  options: ProjectDetailOptions,
  call: (client: Client) => Promise<T & { scene?: unknown }>
): Promise<T & { scene?: unknown }> {
  return cloudCall(
    config,
    (client) => {
      // The SDK does not expose include_scene yet. Keep its auth and HTTP handling.
      const fetch = client.fetch
      if (options.includeScene && fetch) {
        client.fetch = (input, init) => {
          if (typeof input !== 'string') return fetch(input, init)
          const url = new URL(input)
          url.searchParams.set('include_scene', 'true')
          return fetch(url.href, init)
        }
      }
      return call(client)
    },
    { signal: options.signal }
  )
}

function sceneForRevision(
  value: unknown,
  revision: RemoteProject['revision']
): RemoteProjectScene | undefined {
  if (!value || typeof value !== 'object') return undefined
  const scene = value as Partial<RemoteProjectScene>
  if (
    typeof scene.version_id === 'string' &&
    scene.version_id.length > 0 &&
    scene.version_id === revision &&
    typeof scene.glb_artifact_id === 'string' &&
    scene.glb_artifact_id.length > 0 &&
    typeof scene.artifact_graph_id === 'string' &&
    scene.artifact_graph_id.length > 0 &&
    typeof scene.kcl_lib_version === 'string' &&
    scene.kcl_lib_version.length > 0 &&
    scene.graph_schema_version === 1 &&
    scene.filenames &&
    typeof scene.filenames === 'object' &&
    !isArray(scene.filenames)
  ) {
    return {
      version_id: scene.version_id,
      glb_artifact_id: scene.glb_artifact_id,
      artifact_graph_id: scene.artifact_graph_id,
      kcl_lib_version: scene.kcl_lib_version,
      graph_schema_version: scene.graph_schema_version,
      filenames: scene.filenames,
    }
  }
}

export async function getRemoteProject(
  config: CloudApiConfig,
  projectId: string,
  options: ProjectDetailOptions = {}
): Promise<RemoteProject> {
  const detail = await projectDetailCall(config, options, (client) =>
    projects.get_project({ client, id: projectId })
  )
  return normalizeProjectDetail(detail, options.includeScene)
}

function normalizeProjectDetail(
  {
    scene,
    summary,
    ...detail
  }: Omit<RemoteProject, 'scene'> & {
    summary?: unknown
    scene?: unknown
  },
  includeScene = false
): RemoteProject {
  // The API preview wraps the project summary, while the released SDK expects
  // the flat response. Preserve the runtime shape on either API environment.
  const project = isRemoteProjectSummary(summary)
    ? { ...summary, files: detail.files }
    : detail
  const savedScene = includeScene
    ? sceneForRevision(scene, project.revision)
    : undefined
  return savedScene ? { ...project, scene: savedScene } : project
}

export async function getRemoteProjectVersion(
  config: CloudApiConfig,
  project: RemoteProject,
  revision: Revision,
  options: ProjectDetailOptions = {}
): Promise<RemoteProject> {
  const version = await projectDetailCall(config, options, (client) =>
    projects.get_project_version({
      client,
      id: project.id,
      version_id: revision,
    })
  )
  return {
    ...project,
    revision: version.id,
    preview_status: version.preview_status,
    title: version.title,
    description: version.description,
    files: version.files,
    entrypoint_path: version.entrypoint_path,
    project_toml_path: version.project_toml_path,
    scene:
      options.includeScene && version.id === revision
        ? sceneForRevision(version.scene, version.id)
        : undefined,
  }
}

export async function downloadRemoteProjectScene(
  config: CloudApiConfig,
  projectId: string,
  scene: RemoteProjectScene,
  signal: AbortSignal
) {
  const { version_id, glb_artifact_id, artifact_graph_id } = scene
  if (
    ![projectId, version_id, glb_artifact_id, artifact_graph_id].every(isUuid)
  )
    return Promise.reject(new Error('Invalid saved scene artifact IDs.'))

  // One cancellation owns both HTTP bodies, including on a partial failure.
  const download = new AbortController()
  const requestSignal = AbortSignal.any([signal, download.signal])
  return cloudCall(
    config,
    async (client) => {
      const fetch = client.fetch
      if (!fetch || !client.baseUrl)
        return Promise.reject(new Error('The cloud API client is unavailable.'))
      const read = async (id: string) => {
        const response = await fetch(
          `${client.baseUrl}/user/projects/${projectId}/versions/${version_id}/artifacts/${id}/contents`,
          {
            method: 'GET',
            headers: client.token
              ? { Authorization: `Bearer ${client.token}` }
              : {},
          }
        )
        if (!response.ok)
          return Promise.reject(
            new CloudApiError(
              response.status,
              'Could not read the saved scene artifact.'
            )
          )
        return response
      }
      try {
        const [glb, graph] = await Promise.all([
          read(glb_artifact_id).then((response) => response.arrayBuffer()),
          read(artifact_graph_id).then(
            async (response): Promise<unknown> => response.json()
          ),
        ])
        requestSignal.throwIfAborted()
        return { glb, graph }
      } finally {
        download.abort()
      }
    },
    { signal: requestSignal }
  )
}

export async function getRemoteProjectThumbnailUrl(
  config: CloudApiConfig,
  project: RemoteProjectSummary
) {
  try {
    const response = await cloudCall(
      config,
      (client) => projects.get_project_thumbnail({ client, id: project.id }),
      // The project cache already tracks revisions, but the HTTP URL is stable.
      { cache: 'reload' }
    )
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (!bytes.length) return undefined
    const mimeType = response.headers.get('content-type')?.split(';')[0]?.trim()
    if (!mimeType?.startsWith('image/')) {
      return Promise.reject(
        new CloudStorageError(
          { stage: 'network', point: 'parse-cloud-api-response' },
          'Invalid cloud project thumbnail content type.'
        )
      )
    }
    let binary = ''
    for (let index = 0; index < bytes.length; index += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
    }
    return `data:${mimeType};base64,${btoa(binary)}`
  } catch (error) {
    if (error instanceof CloudApiError && error.status === 404) return undefined
    return Promise.reject(error)
  }
}

export async function deleteRemoteProject(
  config: CloudApiConfig,
  projectId: string
) {
  await cloudCall(config, (client) =>
    projects.delete_project({ client, id: projectId })
  )
}

export function updateRemoteProjectLibrary(
  config: CloudApiConfig,
  projectId: string,
  libraryId: string | undefined,
  expectedRevision: string
): Promise<RemoteProject> {
  return cloudCall(config, (client) =>
    projects.update_project_library({
      client,
      id: projectId,
      body: { library_id: libraryId, expected_revision: expectedRevision },
    })
  )
}

export function transferRemoteProjectToOrganization(
  config: CloudApiConfig,
  projectId: string
): Promise<RemoteProject> {
  return cloudCall(config, (client) =>
    projects.update_project_organization({ client, id: projectId })
  )
}

export function transferRemoteProjectToPersonal(
  config: CloudApiConfig,
  projectId: string
): Promise<void> {
  return cloudCall(config, (client) =>
    projects.delete_project_organization({ client, id: projectId })
  )
}

export async function downloadRemoteProjectArchive(
  config: CloudApiConfig,
  projectId: string,
  revision: Revision,
  fileIds?: readonly string[],
  signal?: AbortSignal
) {
  if (!revision)
    return Promise.reject(
      new Error('Cloud project is missing its revision; download canceled.')
    )
  if (fileIds?.length === 0)
    return Promise.reject(
      new Error('A file download requires at least one file ID.')
    )
  const response = await cloudCall(
    config,
    (client) =>
      projects.download_project_version({
        client,
        id: projectId,
        version_id: revision,
        format: 'zip',
        file_ids: fileIds?.join(','),
      }),
    { signal }
  )
  return response.arrayBuffer()
}

export async function createRemoteProject(
  config: CloudApiConfig,
  projectPath: string,
  files: ProjectArchiveFile[],
  options: {
    publicationMetadata?: ProjectUploadPublicationMetadata
    libraryId?: string
  } = {}
) {
  const uploadFiles = buildProjectUploadFiles(projectPath, files, options)
  const detail = await cloudCall(config, (client) =>
    projects.create_project({ client, files: uploadFiles })
  )
  return normalizeProjectDetail(detail)
}

export async function updateRemoteProject({
  config,
  projectPath,
  project,
  files,
  expectedRevision,
  entrypointPath,
  deletedPaths,
  publicationMetadata: requestedPublicationMetadata,
}: {
  config: CloudApiConfig
  projectPath: string
  project: RemoteProject
  files: ProjectArchiveFile[]
  expectedRevision?: Revision
  entrypointPath?: string
  deletedPaths?: string[]
  publicationMetadata?: ProjectUploadPublicationMetadata
}): Promise<RemoteProject> {
  const publicationMetadata =
    requestedPublicationMetadata ?? getProjectUploadPublicationMetadata(project)

  const uploadFiles = buildProjectUploadFiles(projectPath, files, {
    expectedRevision,
    fallbackTitle: project.title,
    entrypointPath,
    projectTomlPath: project.project_toml_path,
    publicationMetadata,
    deletedPaths,
  })
  const detail = await cloudCall(config, (client) =>
    projects.update_project({ client, id: project.id, files: uploadFiles })
  )
  return normalizeProjectDetail(detail)
}

type BuildProjectFormDataOptions = {
  fallbackTitle?: string
  libraryId?: string
  expectedRevision?: Revision
  entrypointPath?: string
  projectTomlPath?: string
  publicationMetadata?: ProjectUploadPublicationMetadata
  deletedPaths?: string[]
}

function buildProjectUploadFiles(
  projectPath: string,
  files: ProjectArchiveFile[],
  options?: BuildProjectFormDataOptions
): Parameters<typeof projects.create_project>[0]['files'] {
  return withCloudFailureContextSync(
    { stage: 'archive', point: 'prepare-project-upload' },
    () => {
      const error = validateProjectUpload(files)
      if (error) {
        // eslint-disable-next-line suggest-no-throw/suggest-no-throw
        throw error
      }
      const upload = prepareProjectFilesForCloudUpload(
        projectPath,
        files,
        options
      )
      return [
        {
          name: 'body',
          data: new Blob([JSON.stringify(upload.body)], {
            type: 'application/json',
          }),
        },
        ...upload.files.map((file) => ({
          name: file.relativePath,
          data: new Blob([toArrayBuffer(file.data)], {
            type: 'application/octet-stream',
          }),
        })),
      ]
    }
  )
}

function getProjectUploadPublicationMetadata(
  project: RemoteProject
): ProjectUploadPublicationMetadata {
  if (typeof project.description !== 'string') {
    // eslint-disable-next-line suggest-no-throw/suggest-no-throw
    throw new Error(
      `Cloud sync cannot preserve publication metadata for project ${project.id}: missing description.`
    )
  }
  if (!isArray(project.category_ids)) {
    // eslint-disable-next-line suggest-no-throw/suggest-no-throw
    throw new Error(
      `Cloud sync cannot preserve publication metadata for project ${project.id}: missing category_ids.`
    )
  }

  const categoryIds: string[] = []
  for (const categoryId of project.category_ids) {
    if (typeof categoryId !== 'string') {
      // eslint-disable-next-line suggest-no-throw/suggest-no-throw
      throw new Error(
        `Cloud sync cannot preserve publication metadata for project ${project.id}: invalid category_ids.`
      )
    }
    categoryIds.push(categoryId)
  }

  return {
    description: project.description,
    category_ids: categoryIds,
  }
}
