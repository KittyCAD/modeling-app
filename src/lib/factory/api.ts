import {
  addresses,
  ApiError,
  factory,
  projects,
  type Client,
} from '@kittycad/lib'
import { collectApiPages } from '@src/lib/apiPagination'
import {
  isFactoryPartFile,
  parseFactoryJob,
  parseSubmittedJob,
  validateParts,
  type FactoryDelivery,
  type FactoryPart,
  type FactoryWriteResult,
} from '@src/lib/factory/jobs'

export type FactoryOwner = 'org' | 'user'

export async function loadFactoryOptions(
  client: Client,
  owner: FactoryOwner,
  projectId: string,
  includeShipping: boolean
) {
  const [materials, finishes, savedAddresses, versions, jobs] =
    await Promise.all([
      collectApiPages(factory.get_user_factory_materials_pager({ client })),
      collectApiPages(factory.get_user_factory_finishes_pager({ client })),
      includeShipping
        ? collectApiPages(
            owner === 'org'
              ? addresses.list_org_addresses_pager({ client })
              : addresses.list_user_addresses_pager({ client })
          )
        : [],
      !projectId
        ? []
        : collectApiPages(
            projects.list_project_versions_pager({ client, id: projectId })
          ),
      !projectId
        ? []
        : collectApiPages(
            owner === 'org'
              ? factory.list_org_factory_jobs_pager({ client })
              : factory.list_user_factory_jobs_pager({ client })
          ),
    ])
  return {
    materials: materials.map(({ name }) => name),
    finishes: finishes.map(({ name }) => name),
    addresses: savedAddresses.filter((item) => item.postal.country === 'US'),
    versions,
    jobs: jobs.filter(
      (job) => 'project_id' in job && job.project_id === projectId
    ),
  }
}

export async function loadSavedFiles(
  client: Client,
  projectId: string,
  versionId: string
) {
  const saved = await projects.get_project_version({
    client,
    id: projectId,
    version_id: versionId,
  })
  if (saved.id !== versionId)
    return Promise.reject(new Error('The saved version could not be verified.'))
  const paths = saved.files
    .filter((file) => file.file_role === 'project_file')
    .map((file) => file.relative_path)
  return {
    models: paths.filter(isFactoryPartFile),
    pdfs: paths.filter((path) => /\.pdf$/i.test(path)),
  }
}

async function request(
  client: Client,
  path: string,
  body?: FormData
): Promise<unknown> {
  const response = await (client.fetch ?? globalThis.fetch)(
    `${client.baseUrl}${path}`,
    {
      method: body ? 'POST' : 'GET',
      headers: client.token ? { Authorization: `Bearer ${client.token}` } : {},
      body,
    }
  )
  const result: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const message =
      result &&
      typeof result === 'object' &&
      'message' in result &&
      typeof result.message === 'string'
        ? result.message
        : `Factory request failed (${response.status}).`
    return Promise.reject(new ApiError(response.status, undefined, message))
  }
  return result
}

export async function loadSubmittedJob(
  client: Client,
  owner: FactoryOwner,
  projectId: string,
  id: string
) {
  const result = await request(
    client,
    `/${owner}/factory/jobs/${encodeURIComponent(id)}`
  )
  return parseSubmittedJob(result, projectId, id)
}

export async function writeFactoryJob(
  client: Client,
  projectId: string,
  parts: readonly FactoryPart[],
  action: { delivery: FactoryDelivery } | { owner: FactoryOwner; jobId: string }
): Promise<FactoryWriteResult> {
  const problem = validateParts(parts)
  if (problem) return { ok: false, message: problem, uncertain: false }
  const path =
    'delivery' in action
      ? '/user/factory/jobs'
      : `/${action.owner}/factory/jobs/${encodeURIComponent(action.jobId)}/versions`
  const body = new FormData()
  body.set(
    'body',
    new Blob(
      [
        JSON.stringify({
          project_id: projectId,
          parts: parts.map(
            ({
              path,
              project_version_id,
              material,
              finish,
              quantity,
              notes,
              supporting_files,
            }) => ({
              path,
              project_version_id,
              material,
              finish,
              quantity,
              notes: notes?.trim(),
              supporting_files: supporting_files?.map(
                ({ path, project_version_id }) => ({ path, project_version_id })
              ),
            })
          ),
          ...('delivery' in action ? { ...action.delivery, fields: {} } : {}),
        }),
      ],
      { type: 'application/json' }
    ),
    'body.json'
  )
  try {
    const job = parseFactoryJob(await request(client, path, body))
    if (job && ('delivery' in action || job.id === action.jobId))
      return { ok: true, job }
  } catch (error) {
    if (
      error instanceof ApiError &&
      error.status < 500 &&
      error.status !== 408
    ) {
      return { ok: false, uncertain: false, message: error.message }
    }
  }
  return {
    ok: false,
    uncertain: true,
    message:
      'Factory did not confirm the response. Check Manufacturing Jobs before submitting again to avoid a duplicate.',
  }
}
