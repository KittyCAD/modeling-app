import type { LaunchInstruction } from '@src/lib/navigation/registry/launch'
import { PROJECT_ID_QUERY_PARAM } from '@src/lib/constants'

export const projectLaunch = {
  keys: [PROJECT_ID_QUERY_PARAM],
  order: 20,
  matches: (params) => !!params.get(PROJECT_ID_QUERY_PARAM),
  decode: (params) => ({ projectId: params.get(PROJECT_ID_QUERY_PARAM)! }),
} satisfies LaunchInstruction
