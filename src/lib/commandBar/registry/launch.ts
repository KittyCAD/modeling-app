import type { LaunchInstruction } from '@src/lib/navigation/registry/launch'
import { argument } from '@src/lib/navigation/launch'
import {
  CMD_GROUP_QUERY_PARAM,
  CMD_NAME_QUERY_PARAM,
  POOL_QUERY_PARAM,
  ASK_TO_OPEN_QUERY_PARAM,
  VERCEL_PLAYWRIGHT_TOKEN_QUERY_PARAM,
  ALLOW_MOBILE_QUERY_PARAM,
  IMMEDIATE_SIGN_IN_IF_NECESSARY_QUERY_PARAM,
} from '@src/lib/constants'
const reserved = new Set([
  POOL_QUERY_PARAM,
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

export const commandLaunch = {
  keys: [CMD_NAME_QUERY_PARAM, CMD_GROUP_QUERY_PARAM],
  order: 30,
  matches: (params) =>
    !!params.get(CMD_NAME_QUERY_PARAM) && !!params.get(CMD_GROUP_QUERY_PARAM),
  takesArgument: (key) => !reserved.has(key),
  decode(params) {
    const name = params.get(CMD_NAME_QUERY_PARAM)!
    const groupId = params.get(CMD_GROUP_QUERY_PARAM)!
    params.delete(CMD_NAME_QUERY_PARAM)
    params.delete(CMD_GROUP_QUERY_PARAM)
    const argDefaultValues: Record<string, string> = Object.fromEntries(
      [...params].map(([key, value]) => [argument(key), argument(value)])
    )
    return { name, groupId, argDefaultValues }
  },
} satisfies LaunchInstruction
