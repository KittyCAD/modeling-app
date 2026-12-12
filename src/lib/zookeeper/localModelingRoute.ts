import type { LocalModelingApplication } from '@src/lib/localModelingApply'
import type { LocalModelingResult } from '@src/lib/localModelingCommand'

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
  localPilotEnabled: boolean
): { route: 'mini'; prompt: string } | { route: 'zookeeper' } {
  if (!localPilotEnabled) return { route: 'zookeeper' }
  const prefix = /^\s*mini:\s*/i.exec(request)
  return prefix
    ? { route: 'mini', prompt: request.slice(prefix[0].length).trim() }
    : { route: 'zookeeper' }
}
