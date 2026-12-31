import type { MlCopilotServerMessage } from '@kittycad/lib'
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
    ...('ok' in value && typeof value.ok === 'boolean' ? { ok: value.ok } : {}),
  }
}
