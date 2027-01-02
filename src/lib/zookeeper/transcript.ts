import {
  replyFact,
  type ReplyFact,
  type ReplyInterpreter,
} from '@src/lib/zookeeper/replyFacts'
import { promptFiles } from '@src/lib/zookeeper/results'
import { visiblePrompt } from '@src/lib/zookeeper/visiblePrompt'
import { signal } from '@preact/signals-core'
import { isRecord } from '@src/lib/utils'
import {
  decodeReplayFrame,
  makeReplayPageRequest,
  parseReplayResponse,
} from '@src/lib/zookeeper/replayProtocol'

export type Message = {
  /** Local row identity survives prepends, streamed text and late results. */
  readonly key: number
  role: 'user' | 'assistant'
  text: string
  requestId?: string
  attachments?: ReturnType<typeof promptFiles>
  timing?: ReturnType<typeof replyTiming>
  notice?: 'error' | 'info'
  replayProject?: string
  results?: ReplyFact[]
}

/** Offsets are relative to the first live row. Replay pages extend into
 * negative offsets, so loading history never renumbers an existing page. */
type Page = { start: number; rows: readonly Message[] }

function pageIndex(pages: readonly Page[], offset: number) {
  let low = 0
  let high = pages.length
  while (low + 1 < high) {
    const mid = Math.floor((low + high) / 2)
    if (pages[mid].start <= offset) low = mid
    else high = mid
  }
  return low
}

function rowAt(pages: readonly Page[], offset: number) {
  const page = pages[pageIndex(pages, offset)]
  return page.rows[offset - page.start]
}

/** Snapshots share replay pages. The current reply stays separate so each
 * token can replace it without rebuilding the page index or changing keys. */
export class MessageHistory {
  constructor(
    private readonly pages: readonly Page[] = [],
    readonly prepended = 0,
    readonly length = 0,
    private readonly reply?: Message,
    readonly keyAt = (index: number) => rowAt(pages, index - prepended).key
  ) {}

  *[Symbol.iterator]() {
    for (let i = 0; i < this.length; i++) yield this.row(i)
  }

  at(index: number) {
    const i = index < 0 ? this.length + index : index
    return i >= 0 && i < this.length ? this.row(i) : undefined
  }

  row(index: number): Message {
    return this.reply && index === this.length - 1
      ? this.reply
      : rowAt(this.pages, index - this.prepended)
  }

  findLast(matches: (row: Message) => boolean) {
    for (let i = this.length - 1; i >= 0; i--) {
      const row = this.row(i)
      if (matches(row)) return row
    }
  }

  prepend(rows: readonly Message[], joined?: Message, joinIndex = 0) {
    const count = this.prepended + rows.length
    const pages = this.pages.slice()
    if (joined) {
      const offset = joinIndex - this.prepended
      const index = pageIndex(pages, offset)
      const page = pages[index]
      const updated = page.rows.slice()
      updated[offset - page.start] = joined
      pages[index] = { start: page.start, rows: updated }
    }
    if (rows.length) pages.unshift({ start: -count, rows })
    return new MessageHistory(
      pages,
      count,
      this.length + rows.length,
      joined && joinIndex === this.length - 1 ? joined : this.reply
    )
  }

  append(row: Message) {
    const pages = this.pages.slice()
    const start = this.length - this.prepended
    if (this.reply) {
      const last = pages[pages.length - 1]
      pages[pages.length - 1] = {
        start: last.start,
        rows: [...last.rows.slice(0, -1), this.reply],
      }
    }
    pages.push({ start, rows: [row] })
    return new MessageHistory(pages, this.prepended, this.length + 1)
  }

  updateReply(
    change:
      | Pick<Message, 'text' | 'timing'>
      | Required<Pick<Message, 'results'>>
  ) {
    const last = this.at(-1)
    if (last?.role !== 'assistant') return this
    return new MessageHistory(
      this.pages,
      this.prepended,
      this.length,
      { ...last, ...change },
      this.keyAt
    )
  }
}

export function replyTiming(end: Record<string, unknown>) {
  const started =
    typeof end.started_at === 'string' ? Date.parse(end.started_at) : NaN
  const completed =
    typeof end.completed_at === 'string' ? Date.parse(end.completed_at) : NaN
  if (!Number.isFinite(started)) return
  return {
    started,
    seconds:
      completed >= started
        ? Math.floor((completed - started) / 1000)
        : undefined,
  }
}
// Retain only display data. An edit payload can be much larger than its reply.
type Event =
  | {
      user: string
      project?: string
      requestId?: string
      attachments?: Message['attachments']
    }
  | { answer: string; timing?: Message['timing']; notice?: Message['notice'] }
  | { result: ReplyFact }

function events(frames: readonly unknown[], interpret?: ReplyInterpreter) {
  const items: Event[] = []
  for (const frame of frames) {
    const item = decodeReplayFrame(frame)
    if (!isRecord(item)) continue
    if (item.type === 'user' && typeof item.content === 'string') {
      items.push({
        user: visiblePrompt(item.content),
        requestId:
          typeof item.correlation_id === 'string'
            ? item.correlation_id
            : undefined,
        attachments: promptFiles(item.additional_files),
        project:
          typeof item.project_id === 'string'
            ? item.project_id
            : typeof item.project_name === 'string' &&
                /^(local|cloud):/.test(item.project_name)
              ? item.project_name
              : undefined,
      })
    } else if (isRecord(item.end_of_stream)) {
      items.push({
        timing: replyTiming(item.end_of_stream),
        answer:
          typeof item.end_of_stream.whole_response === 'string'
            ? item.end_of_stream.whole_response
            : '',
      })
    } else if ('error' in item) {
      items.push({
        notice: 'error',
        answer:
          isRecord(item.error) && typeof item.error.detail === 'string'
            ? item.error.detail
            : 'Request failed.',
      })
    } else if (isRecord(item.info) && typeof item.info.text === 'string') {
      const text = item.info.text
      if (text.startsWith('Temporary connection issue. Retrying automatically'))
        continue
      if (
        text.startsWith('Manual edits detected since the last Zookeeper state.')
      ) {
        items.push({ result: { activity: { kind: 'warning', text } } })
      } else items.push({ notice: 'info', answer: text })
    } else {
      const result = replyFact(item, interpret)
      if (result) items.push({ result })
    }
  }
  return items
}
export function transcript(
  indexAttachments: (value: unknown) => void,
  interpret?: ReplyInterpreter
) {
  let nextKey = 0
  const messages = signal(new MessageHistory())
  const interrupted = signal<string>()
  const cursor = signal<string>()
  const loading = signal(false)
  const problem = signal('')
  const needsPrompt = signal(false)
  // Until the first prompt or terminal frame, the page can be the tail of
  // an earlier exchange. Keep its leading results for the next prepend.
  const pendingPages: ReplyFact[][] = []
  // An error owns the preceding results even if a partial answer follows.
  // Notices occupy rows but do not end an exchange. Remember the location
  // of the first answer so older results can skip even whole pages of notices.
  let firstAnswer: number | undefined
  let unresolved = true

  function include(frames: readonly unknown[], older: boolean, more: boolean) {
    const preceding: Message[] = []
    const following = older ? messages.peek() : new MessageHistory()
    let results: ReplyFact[] = []
    let firstBoundary: Event | undefined
    let leadingNotices = 0
    let project: string | undefined
    for (const event of events(frames, interpret)) {
      if ('result' in event) {
        results.push(event.result)
        continue
      }
      if ('answer' in event && event.notice === 'info') {
        if (!firstBoundary) leadingNotices++
        preceding.push({
          key: nextKey++,
          role: 'assistant',
          text: event.answer,
          notice: 'info',
        })
        continue
      }
      firstBoundary ??= event
      if ('user' in event) {
        preceding.push({
          key: nextKey++,
          role: 'user',
          text: event.user,
          requestId: event.requestId,
          attachments: event.attachments,
          replayProject: event.project,
        })
        project = event.project
      } else {
        preceding.push({
          key: nextKey++,
          role: 'assistant',
          text: event.answer,
          notice: event.notice,
          timing: event.timing,
          ...(results.length ? { results } : {}),
        })
        project = undefined
      }
      results = []
    }
    const join = firstAnswer
    if (!older || firstBoundary)
      firstAnswer =
        firstBoundary && 'answer' in firstBoundary ? leadingNotices : undefined
    else if (firstAnswer !== undefined) firstAnswer += leadingNotices
    if (!older || unresolved) {
      // Pages arrive newest first. Flatten once on resume instead of copying
      // the whole unfinished turn each time the user asks for older history.
      if (!older || (firstBoundary && !project)) pendingPages.length = 0
      if (results.length && (!firstBoundary || project))
        pendingPages.push(results)
      unresolved = !firstBoundary
      interrupted.value = project
      needsPrompt.value = unresolved && more
    } else if (join !== undefined && results.length) {
      const first = following.at(join)
      if (first?.role === 'assistant') {
        messages.value = following.prepend(
          preceding,
          {
            ...first,
            results: [...results, ...(first.results ?? [])],
          },
          join
        )
        return
      }
    }
    if (!older || preceding.length)
      messages.value = following.prepend(preceding)
  }
  let request: string | undefined
  let timeout: ReturnType<typeof setTimeout> | undefined
  function settle(reason = '') {
    clearTimeout(timeout)
    request = undefined
    loading.value = false
    problem.value = reason
  }
  function reset() {
    pendingPages.length = 0
    firstAnswer = undefined
    unresolved = true
    needsPrompt.value = false
    interrupted.value = undefined
    settle()
    cursor.value = undefined
  }
  return {
    messages,
    interrupted,
    needsPrompt,
    append(
      this: void,
      role: Message['role'],
      text: string,
      prompt?: Pick<Message, 'requestId' | 'attachments'>
    ) {
      messages.value = messages
        .peek()
        .append({ key: nextKey++, role, text, ...prompt })
    },
    started(resuming: boolean) {
      if (resuming)
        messages.value = messages.peek().append({
          key: nextKey++,
          role: 'assistant',
          text: '',
          ...(pendingPages.length
            ? { results: pendingPages.reverse().flat() }
            : {}),
        })
      unresolved = false
      pendingPages.length = 0
      needsPrompt.value = false
      interrupted.value = undefined
    },
    cursor,
    loading,
    problem,
    reset,
    older(ws: WebSocket) {
      const before = cursor.peek()
      if (!before || request) return
      const packet = makeReplayPageRequest(before)
      request = packet.request_id
      loading.value = true
      problem.value = ''
      timeout = setTimeout(
        () => settle('History request timed out. Try again.'),
        60000
      )
      try {
        ws.send(JSON.stringify(packet))
      } catch {
        settle('Could not load history. Try again.')
      }
    },
    receive(frame: unknown, id: string | undefined, initial: boolean) {
      const history = parseReplayResponse(frame)
      if (!history) return false
      if (history.type === 'legacy') {
        if (initial) {
          include(history.messages, false, false)
        }
      } else if (history.type === 'error') {
        if (initial && !history.error.request_id)
          return new Error(history.error.detail)
        if (request && history.error.request_id === request)
          settle(history.error.detail)
      } else {
        const page = history.page
        if (!id || page.conversation_id !== id) return true
        if (page.request_id ? page.request_id !== request : !initial)
          return true
        indexAttachments(page.attachment_ids)
        include(page.messages, !!page.request_id, !!page.next_cursor)
        cursor.value = page.next_cursor
        settle()
      }
      return true
    },
  }
}
