import type { MlToolResult } from '@kittycad/lib'
import { isArray, isRecord } from '@src/lib/utils'

export interface CloudProjectToolChange {
  callId: string
  projectId: string
  refreshLatest?: boolean
  revision?: string
}

// The SDK schema omits these legacy MCP receipts. Keep this list in sync with
// the project mutations emitted by the worker.
type LegacyCloudProjectMutation =
  | 'project_write_file'
  | 'project_mkdir'
  | 'project_rm'
  | 'project_cp'
  | 'project_mv'

const toolMutatesCloudProject = new Map(
  Object.entries({
    cloud_project_saved: true,
    edit_kcl_code: false,
    mechanical_knowledge_base: false,
    text_to_cad: false,
    project_write_file: true,
    project_mkdir: true,
    project_rm: true,
    project_cp: true,
    project_mv: true,
  } satisfies Record<
    MlToolResult['type'] | LegacyCloudProjectMutation,
    boolean
  >)
)

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

function projectMetadata(value: unknown): Record<string, unknown> | undefined {
  if (!isRecord(value) || value.isError === true) return
  if (
    typeof value.id === 'string' &&
    (typeof value.revision === 'string' || typeof value.revision === 'number')
  )
    return value
  if (isRecord(value.structuredContent))
    return projectMetadata(value.structuredContent)
  if (isArray(value.content)) {
    for (const block of value.content) {
      if (
        isRecord(block) &&
        block.type === 'text' &&
        typeof block.text === 'string'
      ) {
        const metadata = projectMetadata(parseJson(block.text))
        if (metadata) return metadata
      }
    }
  }
}

/** MCP mutations return acknowledged Project metadata, including its identity. */
export function parseCloudProjectToolChange(
  message: unknown
): CloudProjectToolChange | undefined {
  if (
    !isRecord(message) ||
    !isRecord(message.tool_output) ||
    !isRecord(message.tool_output.result)
  )
    return
  const result = message.tool_output.result
  if (
    typeof result.type !== 'string' ||
    typeof result.call_id !== 'string' ||
    !result.call_id ||
    result.ok !== true ||
    result.error != null ||
    typeof result.project_id !== 'string'
  )
    return
  if (!toolMutatesCloudProject.get(result.type)) return
  const metadata = projectMetadata(result.output)
  if (typeof metadata?.id !== 'string' || !metadata.id) return
  if (result.project_id !== `cloud:${metadata.id}`) return
  return {
    callId: result.call_id,
    projectId: metadata.id,
    revision: String(metadata.revision),
    ...(result.type === 'cloud_project_saved' && { refreshLatest: true }),
  }
}
