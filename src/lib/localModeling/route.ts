import type { LocalModelingApplication } from '@src/lib/localModeling/apply'
import { isLocalModelingCandidate } from '@src/lib/localModeling/command'
import type { LocalModelingResult } from '@src/lib/localModeling/command'

export type LocalModelingPanelState =
  | { status: 'loading'; request: string; progress?: number }
  | {
      status: 'complete'
      request: string
      result: LocalModelingResult
      application?: LocalModelingApplication
    }

export function routeZookeeperPrompt(
  request: string,
  localPilotEnabled: boolean,
  options: {
    modelReady?: boolean
    hasAttachments?: boolean
    hasSelection?: boolean
  } = {}
):
  | { route: 'mini'; prompt: string; fallbackToZookeeper: boolean }
  | { route: 'zookeeper' } {
  if (!localPilotEnabled) return { route: 'zookeeper' }
  const prefix = /^\s*mini:\s*/i.exec(request)
  if (prefix)
    return {
      route: 'mini',
      prompt: request.slice(prefix[0].length).trim(),
      fallbackToZookeeper: false,
    }
  return options.modelReady &&
    !options.hasAttachments &&
    isLocalModelingCandidate(request, options.hasSelection ?? false)
    ? { route: 'mini', prompt: request, fallbackToZookeeper: true }
    : { route: 'zookeeper' }
}
