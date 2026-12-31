import { binaryToUuid } from '@src/lib/utils'
import type { AttachmentRef, MlCopilotFile } from '@kittycad/lib'
import { signal } from '@preact/signals-core'
import { isArray, isRecord } from '@src/lib/utils'
export type ZookeeperAttachmentFetchState =
  | { status: 'loading'; attachmentId?: string }
  | { status: 'loaded'; file: MlCopilotFile }
  | { status: 'error'; message: string }

export const getZookeeperAttachmentKey = (
  attachmentRef: Pick<AttachmentRef, 'prompt_id' | 'seq' | 'index'>
): string =>
  `${attachmentRef.prompt_id}:${attachmentRef.seq}:${attachmentRef.index}`

function validRef(ref: unknown): ref is AttachmentRef {
  return (
    isRecord(ref) &&
    typeof ref.prompt_id === 'string' &&
    Number.isSafeInteger(ref.seq) &&
    Number.isSafeInteger(ref.index)
  )
}
function resultFile(file: unknown): file is MlCopilotFile {
  return (
    isRecord(file) &&
    typeof file.name === 'string' &&
    typeof file.mimetype === 'string' &&
    (file.data instanceof Uint8Array ||
      (isArray(file.data) &&
        file.data.every(
          (x) =>
            typeof x === 'number' && Number.isInteger(x) && x >= 0 && x <= 255
        ))) &&
    (file.attachment_ref === undefined || validRef(file.attachment_ref))
  )
}
export function resultFiles(value: unknown) {
  if (isRecord(value) && isArray(value.files) && value.files.every(resultFile))
    return value.files
}
/** Transfers are scoped to the displayed conversation and never start an edit group. */
export function transfers(socket: () => WebSocket | undefined) {
  const states = signal<Record<string, ZookeeperAttachmentFetchState>>({})
  const ids = new Map<string, string>()
  const pending = new Map<string, ReturnType<typeof setTimeout>>()
  function finish(key: string, result: ZookeeperAttachmentFetchState) {
    if (!pending.has(key)) return
    clearTimeout(pending.get(key))
    pending.delete(key)
    states.value = { ...states.peek(), [key]: result }
  }
  function fail(key: string, detail?: unknown) {
    const message =
      typeof detail === 'string' && detail.trim()
        ? detail
        : 'Attachment unavailable.'
    finish(key, { status: 'error', message })
  }
  // A retry can use an ID learned from replay after a positional fetch timed out.
  // Match the request that is in flight, even when both point to the same file.
  function matches(key: string, attachmentId?: string) {
    const state = states.peek()[key]
    return state?.status === 'loading' && state.attachmentId === attachmentId
  }
  return {
    states,
    index(this: void, value: unknown) {
      if (!isRecord(value)) return
      for (const [id, raw] of Object.entries(value)) {
        if (!isRecord(raw)) continue
        const ref = {
          ...raw,
          prompt_id:
            raw.prompt_id instanceof Uint8Array
              ? binaryToUuid(raw.prompt_id)
              : raw.prompt_id,
        }
        if (id && validRef(ref)) ids.set(getZookeeperAttachmentKey(ref), id)
      }
    },
    reset() {
      ids.clear()
      for (const timer of pending.values()) clearTimeout(timer)
      pending.clear()
      states.value = {}
    },
    fetch(this: void, ref: AttachmentRef) {
      const key = getZookeeperAttachmentKey(ref)
      if (pending.has(key) || states.peek()[key]?.status === 'loaded') return
      pending.set(
        key,
        setTimeout(() => fail(key), 30000)
      )
      const attachmentId = ids.get(key)
      states.value = {
        ...states.peek(),
        [key]: { status: 'loading', attachmentId },
      }
      const ws = socket()
      if (ws?.readyState !== 1) return fail(key)
      try {
        ws.send(
          JSON.stringify(
            attachmentId
              ? { type: 'fetch_attachment_by_id', attachment_id: attachmentId }
              : {
                  type: 'fetch_attachments',
                  prompt_id: ref.prompt_id,
                  seq: ref.seq,
                  indices: [ref.index],
                  supports_attachments_error: true,
                }
          )
        )
      } catch {
        fail(key)
      }
    },
    receive(frame: Record<string, unknown>) {
      const response = frame.attachment_by_id ?? frame.attachment_by_id_error
      if (isRecord(response) && typeof response.attachment_id === 'string') {
        for (const key of pending.keys()) {
          if (!matches(key, response.attachment_id)) continue
          if (resultFile(response.file))
            finish(key, { status: 'loaded', file: response.file })
          else fail(key, response.detail)
        }
        return true
      }
      const error = frame.attachments_error
      if (isRecord(error) && isArray(error.indices)) {
        for (const index of error.indices) {
          const ref = { ...error, index }
          if (!validRef(ref)) continue
          const key = getZookeeperAttachmentKey(ref)
          if (matches(key)) fail(key, error.detail)
        }
        return true
      }
      if (!isRecord(frame.attachments) || !isArray(frame.attachments.files))
        return false
      for (const file of frame.attachments.files) {
        if (!resultFile(file) || !file.attachment_ref) continue
        const key = getZookeeperAttachmentKey(file.attachment_ref)
        if (matches(key)) finish(key, { status: 'loaded', file })
      }
      return true
    },
  }
}

/** Instruction files are private prompt context. Only user attachments belong
 * on the transcript, where a reference can stand in for the original bytes. */
export function promptFiles(value: unknown) {
  if (!isArray(value)) return
  const files: MlCopilotFile[] = []
  for (const file of value) {
    if (!resultFile(file)) continue
    const instruction = file.metadata?.zds_instruction
    if (instruction === 'APP_USAGE.md' || instruction === 'zookeeper.md')
      continue
    files.push({
      name: file.name,
      mimetype: file.mimetype,
      data: file.attachment_ref ? [] : file.data,
      attachment_ref: file.attachment_ref,
    })
  }
  return files.length ? files : undefined
}
