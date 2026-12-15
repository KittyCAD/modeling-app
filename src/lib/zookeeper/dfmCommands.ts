import type { KclManager } from '@src/lang/KclManager'
import {
  type DfmFeatureRequest,
  type DfmFeatureResult,
  type DfmFeatureSelector,
  dfmFeatureGroups,
} from '@src/lib/dfm/featureSelection'
import { isArray } from '@src/lib/utils'

const categories = Object.keys(dfmFeatureGroups) as Array<
  keyof typeof dfmFeatureGroups
>
const maxIds = 128

export const dfmCommandDefinition = {
  id: 'dfm.select_features' as const,
  title: 'Open DfM Review and select features',
  description:
    'Open DfM Review in the active Design Studio editor. Omit both arguments to open the Features tab. Provide a feature category or exact reviewed feature IDs to reveal those rows and highlight their faces. Use for requests to show or select pockets, bosses, blind holes, through holes, openings, walls, or specific DfM features.',
  input_schema: {
    type: 'object',
    properties: {
      category: { type: 'string', enum: categories },
      feature_ids: {
        type: 'array',
        items: { type: 'string', maxLength: 200 },
        minItems: 1,
        maxItems: maxIds,
      },
    },
    additionalProperties: false,
  },
}

export class DfmCommandError extends Error {}

export type DfmCommand = {
  command_id: 'dfm.select_features'
  arguments: { selector?: DfmFeatureSelector }
}

export function parseDfmCommand(
  id: string,
  args: Record<string, unknown>
): DfmCommand | DfmCommandError | undefined {
  if (id !== dfmCommandDefinition.id) return
  const { category, feature_ids: ids } = args
  const group =
    typeof category === 'string'
      ? categories.find(
          (value) => value.toLowerCase() === category.toLowerCase()
        )
      : undefined
  if (
    Object.keys(args).some(
      (key) => key !== 'category' && key !== 'feature_ids'
    ) ||
    (category !== undefined && (!group || ids !== undefined)) ||
    (ids !== undefined && !validIds(ids))
  ) {
    return new DfmCommandError(
      'Choose one DfM feature group or a list of feature IDs.'
    )
  }
  return {
    command_id: id,
    arguments: {
      selector: group
        ? { category: group }
        : ids === undefined
          ? undefined
          : { ids: [...new Set(ids)] },
    },
  }
}

function validIds(ids: unknown): ids is string[] {
  return (
    isArray(ids) &&
    ids.length > 0 &&
    ids.length <= maxIds &&
    ids.every(
      (id) => typeof id === 'string' && id.length > 0 && id.length <= 200
    )
  )
}

export function parseDfmPrompt(
  prompt: string
): DfmCommand | DfmCommandError | undefined {
  const text = prompt
    .trim()
    .toLowerCase()
    .replace(/[.?!]+$/, '')
    .replace(/,?\s+please$/, '')
    .replace(/^(?:(?:please|can you|could you|would you)\s+)+/, '')
  if (
    /^(?:open|run|show)(?: me)? (?:the )?dfm(?: review| features)?$/.test(text)
  ) {
    return parseDfmCommand(dfmCommandDefinition.id, {})
  }
  const selection = text
    .replace(/^open (?:the )?dfm(?: review)? and\s+/, '')
    .match(/^(?:select|highlight|show)(?: me)?\s+(.+)$/)
  if (!selection) return
  const target = selection[1]
    .replace(/^all\s+/, '')
    .replace(/^the\s+/, '')
    .replace(/\s+in (?:the )?dfm(?: review)?$/, '')
    .replace(/^dfm\s+/, '')
    .replaceAll('-', ' ')
  const category =
    categories.find(
      (value) =>
        value.toLowerCase() === target ||
        dfmFeatureGroups[value].toLowerCase() === target
    ) ?? (target === 'pockets' || target === 'recesses' ? 'Pocket' : undefined)
  if (category) return parseDfmCommand(dfmCommandDefinition.id, { category })

  const ids = selection[1]
    .replace(/\s+in (?:the )?dfm(?: review)?$/, '')
    .replace(/^(?:the )?(?:dfm )?feature(?: ids?)?\s+/, '')
    .replaceAll('`', '')
    .split(/\s*(?:,|\band\b)\s*/)
  if (ids.every((id) => /^[a-z][\w-]*(?::[\w-]+)*:\d+$/.test(id))) {
    return parseDfmCommand(dfmCommandDefinition.id, { feature_ids: ids })
  }
  if (/\bdfm\b/.test(text)) {
    return new DfmCommandError(
      'Name a DfM feature group or give the feature IDs you want to select.'
    )
  }
}

export function summarizeDfmResult(result: DfmFeatureResult) {
  if (result.status === 'unavailable') return result.message
  if (result.status === 'opened')
    return 'Opened the **Features** tab in DfM Review.'
  const ids = result.ids
    .slice(0, 20)
    .map((id) => `\`${id.replace(/\`/g, '')}\``)
  const extra = result.ids.length - ids.length
  return `Selected ${result.ids.length} ${result.ids.length === 1 ? 'feature' : 'features'} in **DfM Review** and highlighted their faces.\n\n${ids.join(', ')}${extra ? ` and ${extra} more` : ''}.`
}

export function createDfmCommands(getEditor: () => KclManager | undefined) {
  function execute(command: DfmCommand): Promise<DfmFeatureResult> {
    const model = getEditor()
    if (!model?.modelingState?.matches('idle')) {
      return Promise.resolve({
        status: 'unavailable',
        message:
          'Open the model and finish the current editing tool before using DfM Review.',
      })
    }
    const path = model.path
    const generation = model.engineSceneGenerationSignal.peek()
    const revision = model.execStateSignal.peek()
    const isCurrent = () =>
      getEditor() === model &&
      model.path === path &&
      model.engineSceneGenerationSignal.peek() === generation &&
      model.execStateSignal.peek() === revision
    const signal = model.dfmFeatureRequest
    signal.peek()?.finish({
      status: 'unavailable',
      message: 'A newer DfM selection request replaced this one.',
    })
    return new Promise((resolve) => {
      const request: DfmFeatureRequest = {
        selector: command.arguments.selector,
        isCurrent,
        finish(result) {
          clearTimeout(timeout)
          if (signal.peek() === request) signal.value = null
          resolve(result)
        },
      }
      const timeout = setTimeout(
        () =>
          request.finish({
            status: 'unavailable',
            message:
              'DfM Review did not finish opening or selecting features. Check the panel and try again.',
          }),
        120_000
      )
      signal.value = request
    })
  }
  return { execute }
}
