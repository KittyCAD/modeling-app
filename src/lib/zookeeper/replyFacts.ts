import type { MlCopilotFile } from '@kittycad/lib'
import {
  parseZookeeperActivity,
  type ZookeeperActivity,
} from '@src/lib/zookeeper/next/activityMessages'
import { resultFiles } from '@src/lib/zookeeper/results'
import { isRecord } from '@src/lib/utils'

/** Display data crosses the lifetime boundary between a socket and a chat.
 * No callback here can keep a project, tool or renderer alive. */
export type ReplyDetail = {
  kind?: 'progress'
  label: string
  format: 'text' | 'markdown' | 'code'
  body: string
}
export type ReplyFact =
  | { activity: ZookeeperActivity & { analysis_report_path?: string } }
  | { files: { files: MlCopilotFile[] } }
  | { detail: ReplyDetail }

/** The first interpreter recognizing this payload supplies its display data.
 * Returning undefined leaves it available to a lower priority contributor. */
export type ReplyInterpreter = (
  payload:
    | { kind: 'reasoning'; value: Record<string, unknown> }
    | { kind: 'tool'; value: Record<string, unknown> }
) => ReplyDetail | undefined

export function replyFact(
  frame: Record<string, unknown>,
  interpret?: ReplyInterpreter
): ReplyFact | undefined {
  const attachments = resultFiles(frame.files)
  if (attachments) {
    const files = attachments.map((file) => ({
      name: file.name,
      mimetype: file.mimetype,
      metadata: file.metadata,
      attachment_ref: file.attachment_ref,
      data: file.attachment_ref ? [] : file.data,
    }))
    return { files: { files } }
  }
  if (isRecord(frame.activity) && !('files' in frame)) {
    const activity = parseZookeeperActivity({ activity: frame.activity })
    if (!activity) return
    const path = frame.activity.analysis_report_path
    return {
      activity:
        typeof path === 'string'
          ? { ...activity, analysis_report_path: path }
          : activity,
    }
  }
  if (
    isRecord(frame.reasoning) &&
    typeof frame.reasoning.content === 'string'
  ) {
    const text = frame.reasoning.content
    if (
      text.startsWith('⚠️ Some files were not supported and will be ignored:') ||
      text.startsWith(
        'OpenAI compaction failed. Trying a summary of recent history;'
      )
    )
      return { activity: { kind: 'warning', text } }
  }
  if (!interpret) return
  const detail = isRecord(frame.reasoning)
    ? interpret({ kind: 'reasoning', value: frame.reasoning })
    : isRecord(frame.tool_output) && isRecord(frame.tool_output.result)
      ? interpret({ kind: 'tool', value: frame.tool_output.result })
      : undefined
  if (detail) return { detail }
}
