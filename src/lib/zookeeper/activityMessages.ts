import type { MlCopilotServerMessage } from '@kittycad/lib'

const LEGACY_ATTACHMENT_WARNING =
  '⚠️ Some files were not supported and will be ignored:'
const LEGACY_COMPACTION_WARNING =
  'OpenAI compaction failed. Trying a summary of recent history;'

export type ZookeeperActivity =
  | { kind: 'commentary'; text: string }
  | { kind: 'warning'; text: string }
  | {
      kind: 'tool'
      call_id: string
      name: string
      status: 'started' | 'completed'
      label?: string
      ok?: boolean
      analysis_report_path?: string
    }

export type ActivityItem =
  | ZookeeperActivity
  | { kind: 'legacy'; message: MlCopilotServerMessage }

export const legacyWarningText = (
  message: MlCopilotServerMessage
): string | undefined => {
  if (
    !('reasoning' in message) ||
    (message.reasoning.type !== 'text' && message.reasoning.type !== 'markdown')
  )
    return undefined
  const content = message.reasoning.content
  if (content.startsWith(LEGACY_ATTACHMENT_WARNING))
    return content.replace(/^⚠️\s*/, '')
  return content.startsWith(LEGACY_COMPACTION_WARNING) ? content : undefined
}

export const parseZookeeperActivity = (
  message: MlCopilotServerMessage
): ZookeeperActivity | undefined => {
  if (!('activity' in message)) return undefined

  const value = message.activity
  if (typeof value !== 'object' || value === null) return undefined
  if ('kind' in value && value.kind === 'commentary') {
    return 'text' in value && typeof value.text === 'string'
      ? { kind: 'commentary', text: value.text }
      : undefined
  }
  if ('kind' in value && value.kind === 'warning') {
    return 'text' in value && typeof value.text === 'string'
      ? { kind: 'warning', text: value.text }
      : undefined
  }
  if (
    !('kind' in value && value.kind === 'tool') ||
    !('call_id' in value && typeof value.call_id === 'string') ||
    !('name' in value && typeof value.name === 'string') ||
    !(
      'status' in value &&
      (value.status === 'started' || value.status === 'completed')
    )
  )
    return undefined

  return {
    kind: 'tool',
    call_id: value.call_id,
    name: value.name,
    status: value.status,
    ...('label' in value && typeof value.label === 'string'
      ? { label: value.label }
      : {}),
    ...(value.name === 'save_analysis' &&
    value.status === 'completed' &&
    'ok' in value &&
    value.ok === true &&
    'analysis_report_path' in value &&
    typeof value.analysis_report_path === 'string'
      ? { analysis_report_path: value.analysis_report_path }
      : {}),
    ...('ok' in value && typeof value.ok === 'boolean' ? { ok: value.ok } : {}),
  }
}

export const collectActivityItems = (
  messages: MlCopilotServerMessage[]
): ActivityItem[] => {
  const items: ActivityItem[] = []
  const toolIndexes = new Map<string, number>()

  for (const message of messages) {
    const activity = parseZookeeperActivity(message)
    if (activity === undefined) {
      items.push({ kind: 'legacy', message })
    } else if (activity.kind === 'commentary' || activity.kind === 'warning') {
      items.push(activity)
    } else if (activity.status === 'started') {
      toolIndexes.set(activity.call_id, items.length)
      items.push(activity)
    } else {
      const index = toolIndexes.get(activity.call_id)
      if (index === undefined) {
        items.push(activity)
      } else {
        const started = items[index]
        items[index] =
          started.kind === 'tool' ? { ...started, ...activity } : activity
      }
    }
  }
  return items
}
