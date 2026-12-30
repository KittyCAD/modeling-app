import type { LaunchInstruction } from '@src/lib/navigation/registry/launch'
import { argument } from '@src/lib/navigation/launch'
import {
  CREATE_FILE_URL_PARAM,
  FILE_NAME_QUERY_PARAM,
  CODE_QUERY_PARAM,
} from '@src/lib/constants'
import { base64ToString } from '@src/lib/base64'

export const fileLaunch = {
  keys: [CREATE_FILE_URL_PARAM, FILE_NAME_QUERY_PARAM, CODE_QUERY_PARAM],
  order: 10,
  matches: (params) => params.has(CREATE_FILE_URL_PARAM),
  decode(params) {
    try {
      const code = base64ToString(argument(params.get(CODE_QUERY_PARAM) ?? ''))
      return { kind: 'file', code } as const
    } catch {
      return { kind: 'invalid' } as const
    }
  },
} satisfies LaunchInstruction
