import type { ReplyInterpreter } from '@src/lib/zookeeper/replyFacts'

/** Unlike an edit result, an explicit file explanation contains a historical
 * excerpt. Show it as received even if today's file has changed. */
export const fileReply: ReplyInterpreter = ({ kind, value }) => {
  const { type, content, file_name: name } = value
  if (
    kind !== 'reasoning' ||
    typeof name !== 'string' ||
    typeof type !== 'string' ||
    !/^(created|updated|deleted)_(kcl|project)_file$/.test(type)
  )
    return
  const verb = type.startsWith('deleted')
    ? 'Deleted'
    : type.startsWith('created')
      ? 'Created'
      : 'Updated'
  return {
    label: verb + ' ' + name,
    format: 'code',
    body: verb !== 'Deleted' && typeof content === 'string' ? content : '',
  }
}
