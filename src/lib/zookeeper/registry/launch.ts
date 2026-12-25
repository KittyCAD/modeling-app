import type { LaunchInstruction } from '@src/lib/navigation/registry/launch'
import {
  LEGACY_SEARCH_PARAM_ZOOKEEPER_PROMPT_KEY,
  SEARCH_PARAM_ZOOKEEPER_PROMPT_KEY,
} from '@src/lib/constants'

const keys = [
  SEARCH_PARAM_ZOOKEEPER_PROMPT_KEY,
  LEGACY_SEARCH_PARAM_ZOOKEEPER_PROMPT_KEY,
]
export const promptLaunch = {
  keys,
  order: 40,
  matches: (params) => keys.some((key) => params.has(key)),
  decode: (params) => ({
    prompt: params.get(keys[0]) ?? params.get(keys[1]) ?? '',
  }),
} satisfies LaunchInstruction
