import type { UnitLength } from '@kittycad/lib'
import type { KclManager } from '@src/lang/KclManager'
import {
  EXPORT_TOAST_MESSAGES,
  FILE_EXT,
  PROJECT_ENTRYPOINT,
} from '@src/lib/constants'
import { exportSave } from '@src/lib/exportSave'
import { createKCClient } from '@src/lib/kcClient'
import { getRelativePathIfContained, toWebSafePath } from '@src/lib/paths'
import type { ModelingMachineInput } from '@src/machines/modelingSharedTypes'
import toast from 'react-hot-toast'

const EXPORTS_PATH = '/kcl/exports'
const EXPORT_POLL_MS = 2_000
const EXPORT_TIMEOUT_MS = 20 * 60_000

type SolidWorksExportInput = {
  kclManager: KclManager
  projectPath?: string
  access?: ModelingMachineInput['solidworksExport']
  defaultUnit: UnitLength
  fileName: string
}

export type SolidWorksExportEvent = {
  type: 'Export'
  input: SolidWorksExportInput
}

async function readJob(response: Response) {
  const value: unknown = await response.json()
  if (
    typeof value !== 'object' ||
    value === null ||
    !('id' in value) ||
    typeof value.id !== 'string' ||
    !('status' in value) ||
    typeof value.status !== 'string'
  ) {
    return Promise.reject(new Error('Invalid export response.'))
  }
  return {
    id: value.id,
    status: value.status,
    failure:
      'failure' in value &&
      typeof value.failure === 'object' &&
      value.failure !== null &&
      'message' in value.failure &&
      typeof value.failure.message === 'string'
        ? value.failure.message
        : undefined,
  }
}

async function gatherSources({
  kclManager,
  projectPath,
  access,
  defaultUnit,
}: SolidWorksExportInput) {
  const relativePath = (path: string) => {
    const relative =
      projectPath && getRelativePathIfContained(projectPath, path)
    return relative ? toWebSafePath(relative) : undefined
  }
  const entrypoint = projectPath
    ? relativePath(kclManager.path)
    : PROJECT_ENTRYPOINT
  if (!entrypoint?.endsWith(FILE_EXT)) {
    return Promise.reject(
      new Error('Open a KCL file in the project to export.')
    )
  }

  const files = new Map([[entrypoint, kclManager.code]])
  await Promise.all(
    Object.entries(kclManager.execState.filenames).map(
      async ([moduleId, module]) => {
        if (moduleId === '0' || module?.type !== 'Local') return
        const path = module.value
        const name = relativePath(path)
        if (name === entrypoint) return
        if (!name?.endsWith(FILE_EXT)) {
          return Promise.reject(
            new Error(
              'SolidWorks export supports KCL files inside this project.'
            )
          )
        }
        const contents =
          kclManager.getPendingFileCode(path) ??
          access?.getOpenCode(path) ??
          (await kclManager.systemDeps.textFileIO.read(path))
        files.set(name, contents)
      }
    )
  )
  return {
    entrypoint,
    files: Object.fromEntries(files),
    default_length_unit: defaultUnit,
  }
}

export async function exportSolidWorks(
  input: SolidWorksExportInput,
  signal: AbortSignal
) {
  const token = input.access?.token()
  if (!token) {
    toast.error('SolidWorks export is unavailable for this account.')
    return
  }
  const toastId = toast.loading(EXPORT_TOAST_MESSAGES.START)
  const requestSignal = AbortSignal.any([
    signal,
    AbortSignal.timeout(EXPORT_TIMEOUT_MS),
  ])
  try {
    const project = await gatherSources(input)
    const { baseUrl, fetch: apiFetch } = createKCClient(token, undefined, {
      signal: requestSignal,
      cache: 'no-store',
    })
    if (!apiFetch || !baseUrl) {
      toast.error(EXPORT_TOAST_MESSAGES.FAILED, { id: toastId })
      return
    }
    const request = async (path: string, init?: RequestInit) => {
      const headers = new Headers(init?.headers)
      headers.set('Authorization', `Bearer ${token}`)
      const response = await apiFetch(`${baseUrl}${path}`, {
        ...init,
        headers,
      })
      if (!response.ok) {
        return Promise.reject(
          new Error(
            response.status === 403
              ? 'SolidWorks export is unavailable for this account.'
              : EXPORT_TOAST_MESSAGES.FAILED
          )
        )
      }
      return response
    }
    let job = await readJob(
      await request(EXPORTS_PATH, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idempotency_key: crypto.randomUUID(),
          target: 'solidworks',
          project,
        }),
      })
    )
    const jobPath = `${EXPORTS_PATH}/${encodeURIComponent(job.id)}`
    while (
      job.status === 'queued' ||
      job.status === 'running' ||
      job.status === 'finalizing' ||
      job.status === 'cancelling'
    ) {
      await new Promise((resolve) => setTimeout(resolve, EXPORT_POLL_MS))
      job = await readJob(await request(jobPath))
    }
    if (job.status !== 'succeeded') {
      toast.error(job.failure || EXPORT_TOAST_MESSAGES.FAILED, { id: toastId })
      return
    }
    const artifactPath = `${jobPath}/artifact`
    const artifact = await request(artifactPath)
    const contents = new Uint8Array(await artifact.arrayBuffer())
    signal.throwIfAborted()
    const saved = await exportSave({
      fileOperations: input.kclManager.systemDeps.fileOperations,
      files: [{ name: input.fileName, contents }],
      fileName: input.fileName,
      toastId,
    })
    if (saved) {
      await request(artifactPath, { method: 'DELETE' }).catch(
        (error: unknown) =>
          console.warn('Could not release temporary export.', error)
      )
    }
  } catch (error) {
    if (signal.aborted) {
      toast.dismiss(toastId)
    } else {
      toast.error(
        requestSignal.aborted
          ? 'SolidWorks export timed out.'
          : error instanceof Error
            ? error.message
            : EXPORT_TOAST_MESSAGES.FAILED,
        { id: toastId }
      )
    }
  }
}
