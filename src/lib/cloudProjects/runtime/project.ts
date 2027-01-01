import { projects } from '@kittycad/lib'
import { getProjectTomlDefaultFile } from '@src/lib/cloudProjects/runtime/archive'
import {
  firstExistingProjectFile,
  readProjectZip,
  unwrapProjectZip,
} from '@src/lib/cloudProjects/runtime/archiveContents'
import { PROJECT_ENTRYPOINT } from '@src/lib/constants'
import { createKCClient, kcCall } from '@src/lib/kcClient'
import { sanitizeProjectName } from '@src/lib/projectName'
import { err } from '@src/lib/trap'

const DEFAULT_IMPORTED_PROJECT_NAME = 'shared-project'

function publicProjectClient(signal?: AbortSignal) {
  return createKCClient(undefined, undefined, { signal, cache: 'no-store' })
}

export async function getProjectNameById(
  projectId: string,
  signal?: AbortSignal
): Promise<string | Error> {
  const client = publicProjectClient(signal)
  const result = await kcCall(() =>
    projects.get_public_project({
      client,
      id: projectId,
    })
  )

  if (err(result)) {
    return result
  }

  return sanitizeProjectName(
    result.title || DEFAULT_IMPORTED_PROJECT_NAME,
    DEFAULT_IMPORTED_PROJECT_NAME
  )
}

export async function downloadProjectById(
  projectId: string,
  signal?: AbortSignal
) {
  try {
    const result = await kcCall(() =>
      projects.download_public_project({
        client: publicProjectClient(signal),
        id: projectId,
        format: 'zip',
      })
    )
    if (err(result)) return result
    const { files, rootDirectory } = unwrapProjectZip(
      await readProjectZip(await result.arrayBuffer())
    )
    if (!files.length) {
      return new Error('The shared project download did not contain any files.')
    }
    const projectName = sanitizeProjectName(
      rootDirectory ||
        getFilenameStemFromContentDisposition(
          result.headers.get('content-disposition')
        ) ||
        DEFAULT_IMPORTED_PROJECT_NAME,
      DEFAULT_IMPORTED_PROJECT_NAME
    )
    const entrypointFilePath =
      firstExistingProjectFile(
        new Set(files.map((file) => file.relativePath)),
        getProjectTomlDefaultFile(files),
        PROJECT_ENTRYPOINT
      ) ??
      files.find((file) => file.relativePath.endsWith('.kcl'))?.relativePath
    if (!entrypointFilePath) {
      return new Error(
        'The shared project did not include an openable KCL entry file.'
      )
    }
    return { projectName, files, entrypointFilePath }
  } catch (error) {
    return error instanceof Error
      ? error
      : new Error('The shared project download could not be opened.')
  }
}

function getFilenameStemFromContentDisposition(
  contentDisposition: string | null
) {
  if (!contentDisposition) {
    return undefined
  }

  const utf8Match = contentDisposition.match(/filename\*=UTF-8''([^;]+)/i)
  if (utf8Match?.[1]) {
    return stripFileExtension(decodeURIComponent(utf8Match[1]))
  }

  const quotedMatch = contentDisposition.match(/filename=\"?([^\";]+)\"?/i)
  if (quotedMatch?.[1]) {
    return stripFileExtension(quotedMatch[1])
  }

  return undefined
}

function stripFileExtension(filename: string) {
  return filename.replace(/\.[^.]+$/, '')
}
