import type {
  MlCopilotClientMessage,
  MlCopilotServerMessage,
} from '@kittycad/lib'
import { decode } from '@msgpack/msgpack'
import { binaryToUuid, isArray, isRecord, uuidv4 } from '@src/lib/utils'

export type ReplayPage = Omit<
  Extract<MlCopilotServerMessage, { replay_page: unknown }>['replay_page'],
  'messages' | 'attachment_ids'
> & { messages: readonly unknown[]; attachment_ids?: unknown }

export type ReplayPageError = Omit<
  Extract<
    MlCopilotServerMessage,
    { replay_page_error: unknown }
  >['replay_page_error'],
  'code'
> & { code: string }

const decoder = new TextDecoder()

export function decodeZookeeperSocketMessage(
  data: string | ArrayBuffer | Uint8Array
): unknown {
  return typeof data === 'string' ? JSON.parse(data) : decode(data)
}

export function decodeReplayFrame(frame: unknown): unknown {
  if (frame instanceof Uint8Array) return JSON.parse(decoder.decode(frame))
  const values = isRecord(frame) ? Object.values(frame) : frame
  if (isArray(values))
    return JSON.parse(decoder.decode(Uint8Array.from(values, Number)))
}

function readReplayUuid(value: unknown) {
  if (typeof value === 'string' || value instanceof Uint8Array)
    return binaryToUuid(value)
}

export function parseReplayResponse(
  response: unknown
):
  | { type: 'page'; page: ReplayPage }
  | { type: 'error'; error: ReplayPageError }
  | { type: 'legacy'; messages: readonly unknown[] }
  | undefined {
  if (!isRecord(response)) return
  const { replay_page: page, replay_page_error: error, replay } = response
  if (isRecord(page)) {
    const { conversation_id, next_cursor, request_id, messages } = page
    if (
      !isArray(messages) ||
      (request_id != null && typeof request_id !== 'string')
    )
      return
    return {
      type: 'page',
      page: {
        conversation_id: readReplayUuid(conversation_id) ?? '',
        next_cursor: readReplayUuid(next_cursor),
        request_id: request_id ?? undefined,
        messages,
        attachment_ids: page.attachment_ids,
      },
    }
  }
  if (isRecord(error)) {
    const { code, detail, request_id } = error
    if (
      typeof code !== 'string' ||
      typeof detail !== 'string' ||
      (request_id != null && typeof request_id !== 'string')
    )
      return
    return {
      type: 'error',
      error: { code, detail, request_id: request_id ?? undefined },
    }
  }
  if (isRecord(replay) && isArray(replay.messages))
    return { type: 'legacy', messages: replay.messages }
}

export function makeReplayPageRequest(
  cursor: string
): Extract<MlCopilotClientMessage, { type: 'fetch_replay_page' }> {
  return { type: 'fetch_replay_page', cursor, request_id: uuidv4() }
}
