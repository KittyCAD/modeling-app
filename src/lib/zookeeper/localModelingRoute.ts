import type { LocalKclApplication } from '@src/lib/localKclApply'
import type { LocalKclEditResult } from '@src/lib/localKclEdit'
import {
  isLocalKclColorCandidate,
  mentionsColor,
  requestedDimension,
} from '@src/lib/localKclIntent'

export type LocalModelingPanelState =
  | { status: 'loading'; request: string; progress?: number }
  | {
      status: 'complete'
      request: string
      result: LocalKclEditResult
      application?: LocalKclApplication
    }

function isLocalKclCandidate(request: string): boolean {
  if (!request.trim() || request.length > 160) return false
  if (isLocalKclColorCandidate(request)) return true
  if (mentionsColor(request)) return false
  if (
    /\?|^\s*(what|how|why|when|where|can|could|should)\b/i.test(request) ||
    /\b(more|less|larger|smaller|longer|shorter|thicker|thinner|again|previous|before|bevel|chamfer|drill|hole|move|translate|rotate|scale|color|colour|paint|offset|loft|revolve|sweep|mirror|pattern|array|union|subtract|boolean|render|export|texture|sphere|slot|bolt|cut|circle|groove|draw|not|never|without|except)\b/i.test(
      request
    ) ||
    /\b(?:do not|don't|dont)\b/i.test(request)
  )
    return false
  if (requestedDimension(request) === undefined) return false
  const operations = [
    /\b(edges?|corners?|rims?)\b/i.test(request) &&
      /\b(fillets?|round(?:ed)?|smooth|soften)\b/i.test(request),
    /\b(hollow|shell|walls?)\b/i.test(request) &&
      /\b(this|selected|body|part|face|solid|enclosure)\b/i.test(request),
    /\b(sketch(?:ed)?|profiles?|regions?|areas?)\b/i.test(request) &&
      /\b(extrud(?:e|ed|ing)|extrusion|pull|push|extend|raise)\b/i.test(
        request
      ),
  ]
  return operations.filter(Boolean).length === 1
}

export function routeZookeeperPrompt(
  request: string,
  localPilotEnabled: boolean,
  options: {
    modelReady?: boolean
    hasSelection?: boolean
    hasAttachments?: boolean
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
    options.hasSelection &&
    !options.hasAttachments &&
    isLocalKclCandidate(request)
    ? { route: 'mini', prompt: request, fallbackToZookeeper: true }
    : { route: 'zookeeper' }
}
