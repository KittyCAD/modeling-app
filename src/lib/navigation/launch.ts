import {
  ASK_TO_OPEN_QUERY_PARAM,
  CMD_GROUP_QUERY_PARAM,
  CMD_NAME_QUERY_PARAM,
  CODE_QUERY_PARAM,
  CREATE_FILE_URL_PARAM,
  FILE_NAME_QUERY_PARAM,
  POOL_QUERY_PARAM,
  PROJECT_ID_QUERY_PARAM,
  LEGACY_SEARCH_PARAM_ZOOKEEPER_PROMPT_KEY,
  SEARCH_PARAM_ZOOKEEPER_PROMPT_KEY,
  VERCEL_PLAYWRIGHT_TOKEN_QUERY_PARAM,
  ALLOW_MOBILE_QUERY_PARAM,
  IMMEDIATE_SIGN_IN_IF_NECESSARY_QUERY_PARAM,
} from '@src/lib/constants'
import { base64ToString } from '@src/lib/base64'

const reserved = new Set([
  POOL_QUERY_PARAM,
  SEARCH_PARAM_ZOOKEEPER_PROMPT_KEY,
  LEGACY_SEARCH_PARAM_ZOOKEEPER_PROMPT_KEY,
  ASK_TO_OPEN_QUERY_PARAM,
  VERCEL_PLAYWRIGHT_TOKEN_QUERY_PARAM,
  ALLOW_MOBILE_QUERY_PARAM,
  IMMEDIATE_SIGN_IN_IF_NECESSARY_QUERY_PARAM,
  'workspace',
  'job',
  'library',
  'file',
  'version',
  'scope',
  'tab',
  'settings',
  'telemetry',
  'sort_by',
  'guide',
  'action',
  'callbackUrl',
])

/** Drop instructions without decoding their payloads again during publication. */
export function persistentQuery(search: string) {
  const params = new URLSearchParams(search)
  for (const key of [...params.keys()]) {
    if (key.startsWith('ui.')) params.delete(key)
  }
  params.delete(ASK_TO_OPEN_QUERY_PARAM)
  params.delete(IMMEDIATE_SIGN_IN_IF_NECESSARY_QUERY_PARAM)
  params.delete(VERCEL_PLAYWRIGHT_TOKEN_QUERY_PARAM)
  if (params.get('action') === 'new-token') params.delete('action')
  if (params.has(CREATE_FILE_URL_PARAM)) {
    params.delete(CREATE_FILE_URL_PARAM)
    params.delete(FILE_NAME_QUERY_PARAM)
    params.delete(CODE_QUERY_PARAM)
  }
  if (params.get(PROJECT_ID_QUERY_PARAM)) params.delete(PROJECT_ID_QUERY_PARAM)
  if (params.get(CMD_NAME_QUERY_PARAM) && params.get(CMD_GROUP_QUERY_PARAM)) {
    for (const key of [...params.keys()])
      if (!reserved.has(key)) params.delete(key)
  }
  params.delete(SEARCH_PARAM_ZOOKEEPER_PROMPT_KEY)
  params.delete(LEGACY_SEARCH_PARAM_ZOOKEEPER_PROMPT_KEY)
  return params
}

// Older command links encode arguments before passing them to URLSearchParams.
function argument(value: string) {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/** Consume one instruction at a time. A prompt can accompany an import and belongs to the resulting project. */
export function readLaunch(search: string, desktop: boolean) {
  const params = new URLSearchParams(search)
  if (!desktop && params.has(ASK_TO_OPEN_QUERY_PARAM)) return
  function remaining(...keys: string[]) {
    for (const key of keys) params.delete(key)
    return params.toString()
  }
  if (params.has(CREATE_FILE_URL_PARAM)) {
    const code = params.get(CODE_QUERY_PARAM) ?? ''
    const rest = remaining(
      CREATE_FILE_URL_PARAM,
      FILE_NAME_QUERY_PARAM,
      CODE_QUERY_PARAM
    )
    try {
      return {
        kind: 'file',
        code: base64ToString(argument(code)),
        rest,
      } as const
    } catch {
      return { kind: 'invalid', rest } as const
    }
  }
  const projectId = params.get(PROJECT_ID_QUERY_PARAM)
  if (projectId)
    return {
      kind: 'project',
      projectId,
      rest: remaining(PROJECT_ID_QUERY_PARAM),
    } as const
  const name = params.get(CMD_NAME_QUERY_PARAM)
  const groupId = params.get(CMD_GROUP_QUERY_PARAM)
  if (name && groupId) {
    params.delete(CMD_NAME_QUERY_PARAM)
    params.delete(CMD_GROUP_QUERY_PARAM)
    const args = [...params].filter(([key]) => !reserved.has(key))
    const argDefaultValues: Record<string, string> = Object.fromEntries(
      args.map(([key, value]) => [argument(key), argument(value)])
    )
    return {
      kind: 'command',
      name,
      groupId,
      argDefaultValues,
      rest: remaining(...args.map(([key]) => key)),
    } as const
  }
  const prompt =
    params.get(SEARCH_PARAM_ZOOKEEPER_PROMPT_KEY) ??
    params.get(LEGACY_SEARCH_PARAM_ZOOKEEPER_PROMPT_KEY)
  if (prompt)
    return {
      kind: 'prompt',
      prompt,
      rest: remaining(
        SEARCH_PARAM_ZOOKEEPER_PROMPT_KEY,
        LEGACY_SEARCH_PARAM_ZOOKEEPER_PROMPT_KEY
      ),
    } as const
}
