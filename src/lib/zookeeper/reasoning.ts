import type { ReplyInterpreter } from '@src/lib/zookeeper/replyFacts'
import { isArray, isRecord } from '@src/lib/utils'

/** Older conversations describe a plan as ordered steps with target files. */
export const reasoning: ReplyInterpreter = ({ kind, value }) => {
  if (kind !== 'reasoning') return
  const { type, content, steps } = value
  if (type === 'design_plan' && isArray(steps)) {
    const lines = steps.flatMap((step) => {
      if (!isRecord(step) || typeof step.edit_instructions !== 'string')
        return []
      const path =
        typeof step.filepath_to_edit === 'string' ? step.filepath_to_edit : ''
      return [(path ? path + ' — ' : '') + step.edit_instructions]
    })
    if (lines.length)
      return {
        label: 'Design plan',
        format: 'text',
        body: lines.map((line, i) => i + 1 + '. ' + line).join('\n'),
      }
  }
  if (
    (type === 'text' || type === 'markdown') &&
    typeof content === 'string' &&
    content.trim()
  ) {
    return { kind: 'progress', label: 'Reasoning', format: type, body: content }
  }
}
