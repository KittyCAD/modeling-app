import type { LocalKclApplication } from '@src/lib/localKclApply'
import type { LocalKclEditResult } from '@src/lib/localKclEdit'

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
  if (
    /\?|^\s*(what|how|why|when|where|can|could|should)\b/i.test(request) ||
    /\b(more|less|larger|smaller|longer|shorter|thicker|thinner|again|previous|before|bevel|chamfer|drill|hole|move|translate|rotate|scale|color|colour|paint|offset|loft|revolve|sweep|mirror|pattern|array|union|subtract|boolean|render|export|texture|sphere|slot|bolt|cut|circle|groove|draw|not|never|without|except)\b/i.test(
      request
    ) ||
    /\b(?:do not|don't|dont)\b/i.test(request)
  )
    return false
  const numbers = request.match(/[-+]?(?:\d+(?:\.\d+)?|\.\d+)/g)
  const dimensions = request.match(
    /(?<![a-z0-9])(?:\d+(?:\.\d+)?|\.\d+)\s*(?:millimeters?|millimetres?|centimeters?|centimetres?|meters?|metres?|inches|inch|feet|foot|mm|cm|ft|in|m)\b/gi
  )
  if (numbers?.length !== 1 || dimensions?.length !== 1) return false
  const dimensionValue = dimensions[0].match(/^(?:\d+(?:\.\d+)?|\.\d+)/)?.[0]
  if (
    !dimensionValue ||
    numbers[0] !== dimensionValue ||
    Number(dimensionValue) <= 0 ||
    Number(dimensionValue) > 100_000
  )
    return false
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
  options: { hasSelection?: boolean; hasAttachments?: boolean } = {}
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
  return options.hasSelection &&
    !options.hasAttachments &&
    isLocalKclCandidate(request)
    ? { route: 'mini', prompt: request, fallbackToZookeeper: true }
    : { route: 'zookeeper' }
}
