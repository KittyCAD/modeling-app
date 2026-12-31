import type { ReplyInterpreter } from '@src/lib/zookeeper/replyFacts'
import { isArray, isRecord } from '@src/lib/utils'

/** File changes come from the patch. The outputs can include unmodified
 * project files and have no place in a historical receipt. */
export const kclReply: ReplyInterpreter = ({ kind, value }) => {
  const { type, content, code, error } = value
  if (kind === 'tool') {
    if (type !== 'edit_kcl_code') return
    const patch = value.zookeeper_edit_patch
    const files =
      isRecord(patch) && isArray(patch.changed_files)
        ? patch.changed_files.flatMap((file) =>
            isRecord(file) &&
            typeof file.path === 'string' &&
            typeof file.status === 'string'
              ? [file.status + ' · ' + file.path]
              : []
          )
        : []
    const success =
      error == null &&
      typeof value.status_code === 'number' &&
      value.status_code >= 200 &&
      value.status_code < 300
    return {
      label: success ? 'KCL edit completed' : 'KCL edit',
      format: 'text',
      body: typeof error === 'string' ? error : files.join('\n'),
    }
  }
  if (type === 'generated_kcl_code' && typeof code === 'string')
    return { label: 'Generated KCL', format: 'code', body: code }
  if (type === 'kcl_code_error' && typeof error === 'string')
    return { label: 'KCL error', format: 'text', body: error }
  if (typeof content === 'string') {
    if (type === 'feature_tree_outline')
      return { label: 'Feature tree', format: 'text', body: content }
    if (type === 'kcl_docs')
      return { label: 'KCL documentation', format: 'markdown', body: content }
    if (type === 'kcl_code_examples')
      return { label: 'KCL examples', format: 'markdown', body: content }
  }
}
