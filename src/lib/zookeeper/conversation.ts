import { replyFact, type ReplyInterpreter } from '@src/lib/zookeeper/replyFacts'
import { transfers, promptFiles } from '@src/lib/zookeeper/results'
import type { SourceReference } from '@src/lib/composer/registry/contract'
import { attachments, encodeAttachments } from '@src/lib/zookeeper/attachments'
import { signal, type Signal } from '@preact/signals-core'
import { encode } from '@msgpack/msgpack'
import { binaryToUuid, isRecord } from '@src/lib/utils'
import { decodeZookeeperSocketMessage } from '@src/lib/zookeeper/replayProtocol'
import type { ProjectEditGroup } from '@src/lib/projectSession/projectEdits'
import { turnEdits, type Edit } from '@src/lib/zookeeper/turnEdits'

import {
  MessageHistory,
  transcript,
  replyTiming,
} from '@src/lib/zookeeper/transcript'
import { reasoningModes } from '@src/lib/zookeeper/modes'
import { visiblePrompt } from '@src/lib/zookeeper/visiblePrompt'
import { SocketConnectionError } from '@src/lib/socket'
import { heartbeat, historyRecovery } from '@src/lib/zookeeper/connection'

import type { promptActivity } from '@src/lib/zookeeper/promptActivity'
import type {
  ApplicationAction,
  ClientCommandTransport,
} from '@src/lib/clientCommands/transport'
export type ProjectRequest = {
  text: string
  prepare: (
    source: Awaited<ReturnType<ConversationInputs['capture']>>,
    requestId: string
  ) => Promise<{ type: string }>
}
export interface ConversationInputs {
  interpret?: ReplyInterpreter
  activity?: ReturnType<typeof promptActivity>
  sent?: (
    conversationId: string,
    projectId: string,
    requestId: string,
    type: string
  ) => void
  retain?: () => Error | (() => void)
  replyFinished?: (result: { reply: string } | { error: string }) => void
  tools?: (
    id: string,
    live: () => boolean
  ) => ClientCommandTransport | undefined
  draftFor?: (id?: string) => Signal<string>
  restore?: () => Promise<string | undefined>
  selected?: (id?: string) => Promise<void>
  associate?: (id: string, signal: AbortSignal) => Promise<void>
  /** Project Sources tracks editor text separately from the revision acknowledged by cloud storage. */
  sourceVersion?: () => unknown
  revision?: () => string | undefined
  authenticate?: (socket: WebSocket) => Error | undefined
  connectionCurrent?: () => boolean
  connect: (id: string | undefined, signal: AbortSignal) => Promise<WebSocket>
  capture: (activeFile?: string) => Promise<{
    project_id: string
    project_name: string
    active_file?: string
    current_files: Record<string, number[]>
  }>
  remember: (id: string, title: string) => Promise<void>
  begin: () => ProjectEditGroup
  apply: (group: ProjectEditGroup, changes: Edit[]) => Promise<void>
}

/** Selection ranges only describe the project files they were resolved against. */
type PromptSnapshot = {
  source: Awaited<ReturnType<ConversationInputs['capture']>>
  version: unknown
  revision?: string
  ranges: Exclude<Awaited<ReturnType<SourceReference>>, Error>
}

/** One project conversation owns its socket. Historical frames only populate
 * the transcript. Each live turn owns its own ordered writes and undo group. */
export function conversation(inputs: ConversationInputs) {
  const modes = reasoningModes()
  type FollowUp = {
    prepared?: string
    text: string
    activeFile?: string
    references?: readonly SourceReference[]
  }
  const queue = signal<FollowUp[]>([])
  function sendNext() {
    const [next] = queue.peek()
    if (next)
      run(
        next.prepared ?? next.text,
        next.activeFile,
        next,
        next.references,
        undefined,
        next.text
      )
    else settle()
  }
  const steering = signal(false)
  let socket: WebSocket | undefined
  let reflected = false
  const actions = signal(new Map<string, ApplicationAction[]>())
  const downloads = transfers(() => socket)
  const history = transcript(downloads.index, inputs.interpret)
  const { messages, append } = history
  const disconnected = signal(false)
  const busy = signal(false)
  const loadingChat = signal(false)
  const answering = signal(false)
  const error = signal('')
  const denial = signal<{ code: string; detail: string }>()
  const recovery = historyRecovery((signal) => {
    const stopped = lifetime
    void pending.then(() => {
      if (
        !signal.aborted &&
        lifetime === stopped &&
        !busy.peek() &&
        !socket &&
        id.peek()
      )
        run()
    })
  })
  const draft = signal('')
  const draftFor = inputs.draftFor ?? (() => draft)
  const destination = signal<string>()
  const id = signal<string>()
  // A disconnect can reconnect. A disposed chat belongs to a retired account
  // or project, even if a pending Composer callback still holds a reference.
  let disposed = false
  let lifetime = new AbortController()
  let tools: ClientCommandTransport | undefined
  let cloudSave = false
  // Accepted edits survive a socket loss. Cancellation and account disposal
  // still stop writes that have yet to start.
  let edits = new AbortController()
  let turn: ReturnType<typeof turnEdits> | undefined
  let pending: Promise<void> = Promise.resolve()
  let timer: ReturnType<typeof setTimeout> | undefined
  // A reply and its queued follow-ups share one claim through the final write.
  let release: (() => void) | undefined
  function retain() {
    if (release) return true
    const claim = inputs.retain?.()
    if (claim instanceof Error) {
      error.value = claim.message
      return false
    }
    release = claim
    return true
  }
  function settle() {
    const done = release
    release = undefined
    busy.value = false
    done?.()
  }
  function disconnect() {
    loadingChat.value = false
    clearTimeout(timer)
    reflected = false
    downloads.reset()
    history.reset()
    modes.options.value = []
    lifetime.abort()
    tools?.endTurn?.()
    tools = undefined
    socket?.close()
    socket = undefined
  }
  function close() {
    recovery.cancel()
    steering.value = false
    const waiting = queue.peek()
    if (waiting.length) {
      const target = draftFor(destination.peek())
      target.value = [...waiting.map((item) => item.text), target.peek()]
        .filter(Boolean)
        .join('\n\n')
      queue.value = []
    }
    disconnect()
    const group = turn
    answering.value = false
    turn = undefined
    if (group) pending = group.finish().catch(fail)
    const stopped = lifetime
    void pending.then(() => {
      if (lifetime === stopped) settle()
    })
  }
  function fail(reason: unknown) {
    disconnected.value = true
    error.value =
      reason instanceof Error ? reason.message : 'Conversation interrupted.'
    const report = !!turn
    close()
    if (report) inputs.replyFinished?.({ error: error.peek() })
  }
  function lost(reason: unknown) {
    fail(reason)
    if (id.peek()) recovery.schedule()
  }
  function beginReply(
    ws: WebSocket,
    packet: Uint8Array<ArrayBuffer>,
    projectId: string,
    requestId: string | undefined,
    resuming = false
  ) {
    if (reflected)
      return fail(
        new Error('Another client started a reply. Reconnect before sending.')
      )
    if (packet.byteLength > 128 * 1024 * 1024)
      return fail(new Error('Project and attachments exceed 128 MiB.'))
    edits = new AbortController()
    turn = turnEdits(inputs.begin(), inputs.apply, edits.signal, fail)
    answering.value = true
    const conversation = id.peek()
    tools?.beginTurn?.(projectId, (action) => {
      if (!requestId || !conversation) return
      const next = new Map(actions.peek())
      next.set(requestId, [...(next.get(requestId) ?? []), action])
      actions.value = next
      void inputs.activity?.record(conversation, requestId, action.label)
    })
    if (resuming)
      ws.send(JSON.stringify({ type: 'system', command: 'continue' }))
    ws.send(packet)
    history.started(resuming)
    return true
  }
  async function resume(activeFile?: string) {
    const project = history.interrupted.peek()
    const ws = socket
    if (!project || !ws || busy.peek() || !retain()) return
    const { signal } = lifetime
    busy.value = true
    error.value = ''
    try {
      const version = inputs.sourceVersion?.()
      if (version instanceof Error) return fail(version)
      const source = await inputs.capture(activeFile)
      if (signal.aborted) return
      if (version !== inputs.sourceVersion?.())
        return fail(new Error('Project changed. Resume again.'))
      if (
        project !== source.project_id ||
        inputs.connectionCurrent?.() === false
      )
        return fail(
          new Error('Project or account changed. Reopen this conversation.')
        )
      const packet = encode(
        {
          type: 'project_context',
          correlation_id: crypto.randomUUID(),
          ...source,
        },
        { ignoreUndefined: true }
      )
      beginReply(
        ws,
        packet,
        source.project_id,
        messages.peek().findLast((row) => row.role === 'user')?.requestId,
        true
      )
    } catch (reason) {
      if (!signal.aborted) fail(reason)
    }
  }
  async function open(
    prompt?: string,
    activeFile?: string,
    queued?: FollowUp,
    references: readonly SourceReference[] = [],
    request?: ProjectRequest,
    originalText = prompt
  ) {
    const { signal } = lifetime
    const selection = attachments(draftFor(destination.peek()))
    const files = prompt && !queued && !request ? selection.peek() : []
    // Removal can happen while files or selection references are being read.
    // Only the same queue entry may consume its place, even for identical text.
    const removed = () => queued && queue.peek()[0] !== queued
    async function send(ws: WebSocket) {
      try {
        await prepare(ws)
      } catch (reason) {
        if (!removed()) return Promise.reject(reason)
      }
      if (!signal.aborted && !turn && removed()) sendNext()
    }
    async function prepare(ws: WebSocket) {
      const key = id.peek()
      if (!prompt || !key) {
        loadingChat.value = false
        busy.value = reflected
        return
      }
      if (removed()) return
      if (inputs.associate) await inputs.associate(key, signal)
      if (signal.aborted || removed()) return
      const additional_files = files.length
        ? await encodeAttachments(files)
        : undefined
      if (signal.aborted || removed()) return
      // A selection is meaningful only against the files it was resolved on.
      // Recollect both together without repeating attachment or association work.
      let snapshot: PromptSnapshot | undefined
      for (let attempt = 0; attempt < 3; attempt++) {
        const version = inputs.sourceVersion?.()
        if (version instanceof Error) return fail(version)
        const revision = inputs.revision?.()
        const source = await inputs.capture(activeFile)
        if (signal.aborted || removed()) return
        if (version !== inputs.sourceVersion?.()) continue
        const ranges = []
        for (const resolve of references) {
          const result = await resolve(source)
          if (signal.aborted || removed()) return
          if (version !== inputs.sourceVersion?.()) break
          if (result instanceof Error) return fail(result)
          ranges.push(...result)
        }
        if (version === inputs.sourceVersion?.()) {
          snapshot = { source, version, revision, ranges }
          break
        }
      }
      if (!snapshot)
        return fail(new Error('Project changed during capture. Send again.'))
      const { source, version, revision, ranges } = snapshot
      if (inputs.connectionCurrent?.() === false)
        return fail(new Error('Sign-in changed. Send again to reconnect.'))
      const { current_files, ...target } = source
      const cloud =
        cloudSave &&
        source.project_id.startsWith('cloud:') &&
        revision &&
        revision === inputs.revision?.()
      const requestId = crypto.randomUUID()
      const payload = request
        ? await request.prepare(source, requestId)
        : {
            type: 'user',
            correlation_id: requestId,
            content: prompt,
            additional_files,
            source_ranges: ranges.length ? ranges : undefined,
            mode: modes.selected.peek(),
            ...target,
            ...(cloud
              ? {
                  cloud_project: {
                    project_id: source.project_id,
                    expected_revision: revision,
                  },
                }
              : { current_files }),
          }
      if (signal.aborted || removed()) return
      if (version !== inputs.sourceVersion?.())
        return fail(
          new Error('Project changed during preparation. Send again.')
        )
      if (inputs.connectionCurrent?.() === false)
        return fail(new Error('Sign-in changed. Send again.'))
      const packet = encode(payload, { ignoreUndefined: true })
      if (!beginReply(ws, packet, source.project_id, requestId)) return
      inputs.sent?.(key, source.project_id, requestId, payload.type)
      if (files.length)
        selection.value = selection
          .peek()
          .filter((file) => !files.includes(file))
      if (queued) queue.value = queue.peek().slice(1)
      const original = draftFor(destination.peek())
      if (!queued && !request && original.peek().trim() === originalText)
        original.value = ''
      // The server assigns the first chat ID while the user can already
      // be composing a follow-up. Move its text and files together.
      if (!destination.peek() && (original.peek() || selection.peek().length)) {
        const next = draftFor(id.peek())
        const nextFiles = attachments(next)
        if (next !== original && !next.peek() && !nextFiles.peek().length) {
          nextFiles.value = selection.peek()
          selection.value = []
          next.value = original.peek()
          original.value = ''
        }
      }
      destination.value = id.peek()
      const display = originalText || prompt
      append('user', display, { requestId, attachments: additional_files })
      append('assistant', '')
      if (id.peek())
        void inputs.remember(id.peek()!, display).catch((reason) => {
          if (!signal.aborted) error.value = String(reason)
        })
    }
    if (socket) {
      await send(socket)
      return
    }
    timer = setTimeout(
      () => lost(new Error('Zookeeper did not respond. Try again.')),
      30000
    )
    const ws = await inputs.connect(id.peek(), signal)
    if (signal.aborted) {
      ws.close()
      return
    }
    socket = ws
    clearTimeout(timer)
    timer = setTimeout(
      () => lost(new Error('Could not load the conversation.')),
      120000
    )
    const received = heartbeat(ws, signal, lost)
    let awaitingChallenge = true
    ws.onclose = () => {
      if (!signal.aborted) lost(new Error('Connection closed. Try again.'))
    }
    ws.onmessage = ({ data }) => {
      if (signal.aborted) return
      try {
        received()
        const frame = decodeZookeeperSocketMessage(data)
        if (!isRecord(frame)) return
        // The upgrade may already have authenticated this socket. Sending a
        // second Authorization frame would try to change its identity.
        if (
          isRecord(frame.error) &&
          typeof frame.error.detail === 'string' &&
          frame.error.detail.startsWith('Please send `{ headers:')
        ) {
          if (awaitingChallenge) {
            awaitingChallenge = false
            const issue = inputs.authenticate?.(ws)
            if (issue) fail(issue)
          }
          return
        }
        awaitingChallenge = false
        if (downloads.receive(frame)) return
        if (frame.modes_response) {
          modes.receive(frame.modes_response)
          return
        }
        const problem = frame.error ?? frame.access_denied
        if (isRecord(problem) && typeof problem.detail === 'string') {
          if (frame.access_denied && typeof problem.code === 'string')
            denial.value = { code: problem.code, detail: problem.detail }
          fail(new Error(problem.detail))
          return
        }
        const replay = history.receive(frame, id.peek(), !!timer)
        if (replay instanceof Error) return fail(replay)
        if (replay) return
        if (isRecord(frame.conversation_id)) {
          const key = frame.conversation_id.conversation_id
          if (typeof key !== 'string' && !(key instanceof Uint8Array)) return
          const assigned = binaryToUuid(key)
          if (!assigned || (id.peek() && id.peek() !== assigned)) {
            fail(new Error('Unexpected conversation.'))
            return
          }
          if (!timer) return
          clearTimeout(timer)
          timer = undefined
          recovery.ready()
          ws.send(JSON.stringify({ type: 'list_modes' }))
          cloudSave = frame.conversation_id.cloud_project_save === true
          id.value = assigned
          tools = inputs.tools?.(assigned, () => !signal.aborted && !!turn)
          tools?.advertise(ws)
          if (history.needsPrompt.peek()) history.older(ws)
          void send(ws).catch((reason) => {
            if (!signal.aborted) fail(reason)
          })
          return
        }
        if (tools?.handleRequest(ws, frame)) return
        const group = turn
        // Another client owns this exchange. Display its reply without
        // acquiring a project edit group or replaying its commands.
        if (frame.type === 'user' && typeof frame.content === 'string') {
          const requestId =
            typeof frame.correlation_id === 'string'
              ? frame.correlation_id
              : undefined
          if (
            requestId &&
            messages.peek().findLast((row) => row.role === 'user')
              ?.requestId === requestId
          )
            return
          // Local work spans capture, streaming and the final write. A peer's
          // end frame must never unlock the composer or drain our queue.
          if (busy.peek() && !loadingChat.peek() && !reflected) {
            lost(new Error('Another client started a reply. Checking history.'))
            return
          }
          history.started(false)
          append('user', visiblePrompt(frame.content), {
            requestId,
            attachments: promptFiles(frame.additional_files),
          })
          append('assistant', '')
          reflected = true
          busy.value = true
          return
        }
        if (!group && !reflected) return
        if (group && isRecord(frame.tool_output))
          group.receive(frame.tool_output.result)
        const end = frame.end_of_stream
        const delta = isRecord(frame.delta) ? frame.delta.delta : undefined
        const list = messages.peek()
        const last = list.at(-1)
        if (!last || last.role !== 'assistant') return
        const { text: answer, results } = last
        const fact = replyFact(frame, inputs.interpret)
        if (fact) {
          messages.value = list.updateReply({
            results: [...(results ?? []), fact],
          })
        } else if (typeof delta === 'string' || isRecord(end)) {
          const text =
            isRecord(end) && typeof end.whole_response === 'string'
              ? end.whole_response
              : answer + (typeof delta === 'string' ? delta : '')
          messages.value = list.updateReply({
            text,
            ...(isRecord(end) ? { timing: replyTiming(end) } : {}),
          })
        }
        if (isRecord(end)) {
          if (!group) {
            reflected = false
            if (!timer) busy.value = false
            return
          }
          tools?.endTurn?.()
          answering.value = false
          turn = undefined
          const interrupted = steering.peek()
          steering.value = false
          const reply = messages.peek().at(-1)?.text ?? ''
          pending = group.finish().catch(fail)
          void pending.then(() => {
            if (signal.aborted) return
            if (!interrupted) inputs.replyFinished?.({ reply })
            sendNext()
          })
        }
      } catch (reason) {
        fail(reason)
      }
    }
  }
  function run(
    prompt?: string,
    activeFile?: string,
    queued?: FollowUp,
    references: readonly SourceReference[] = [],
    request?: ProjectRequest,
    originalText = prompt
  ) {
    if (disposed || (!queued && busy.peek()) || (prompt && !retain())) return
    recovery.cancel()
    denial.value = undefined
    disconnected.value = false
    loadingChat.value = !prompt && !!id.peek()
    busy.value = true
    error.value = ''
    // An open socket cannot change credentials. Finish any active reply and
    // reconnect before the next turn, keeping queued drafts in order.
    if (socket && inputs.connectionCurrent?.() === false) disconnect()
    if (lifetime.signal.aborted) lifetime = new AbortController()
    const current = lifetime
    void open(
      prompt,
      activeFile,
      queued,
      references,
      request,
      originalText
    ).catch((reason) => {
      if (current.signal.aborted) return
      if (reason instanceof SocketConnectionError) lost(reason)
      else fail(reason)
    })
  }
  function select(key?: string) {
    close()
    disconnected.value = false
    recovery.reset()
    denial.value = undefined
    id.value = key
    actions.value = new Map()
    if (key) void inputs.activity?.load()
    messages.value = new MessageHistory()
    destination.value = key
    draft.value = ''
    error.value = ''
    if (key) run()
  }

  // A selection, New chat or disposal closes the original lifetime.
  // A slow lookup must also leave a new prompt or attachment alone.
  const initial = lifetime.signal
  void inputs.restore?.().then(
    (key) => {
      if (!key || initial.aborted || id.peek() || busy.peek()) return
      const current = draftFor(undefined)
      if (current.peek() || attachments(current).peek().length) return
      select(key)
    },
    () => {
      if (!initial.aborted && !id.peek() && !busy.peek())
        error.value = 'Could not reopen the previous chat.'
    }
  )
  return {
    modes,
    downloads,
    resume,
    queue,
    steering,
    steer(index: number) {
      const items = queue.peek()
      const selected = items[index]
      if (!turn || !selected || steering.peek() || socket?.readyState !== 1)
        return
      try {
        socket.send(JSON.stringify({ type: 'system', command: 'interrupt' }))
        queue.value = [selected, ...items.filter((item) => item !== selected)]
        steering.value = true
      } catch (reason) {
        fail(reason)
      }
    },
    removeQueued(index: number) {
      if (steering.peek() && index === 0) return
      queue.value = queue.peek().filter((_, i) => i !== index)
    },
    messages,
    actionsFor(requestId: string) {
      const conversation = id.value
      return (
        actions.value.get(requestId) ??
        (conversation
          ? inputs.activity
              ?.lookup(conversation, requestId)
              ?.map((label): ApplicationAction => ({ label }))
          : undefined)
      )
    },
    history,
    disconnected,
    denial,
    reconnect() {
      if (!busy.peek() && id.peek() && !socket) {
        recovery.reset()
        run()
      }
    },
    loadOlder() {
      if (socket) history.older(socket)
    },
    busy,
    loadingChat,
    answering,
    error,
    get draft() {
      return draftFor(destination.value)
    },
    id,
    submitRequest(request: ProjectRequest, activeFile?: string) {
      if (!busy.peek()) run(request.text, activeFile, undefined, [], request)
    },
    send(
      activeFile?: string,
      references?: readonly SourceReference[],
      prepared?: string
    ) {
      const originalText = draftFor(destination.peek()).peek().trim()
      const text = prepared?.trim() ?? originalText
      if (!text) return
      if (busy.peek()) {
        if (turn && !attachments(draftFor(destination.peek())).peek().length) {
          queue.value = [
            ...queue.peek(),
            {
              text: originalText || text,
              prepared: text,
              activeFile,
              references,
            },
          ]
          draftFor(destination.peek()).value = ''
        }
        return
      }
      run(text, activeFile, undefined, references, undefined, originalText)
    },
    select(key?: string) {
      if (disposed) return
      if ((busy.peek() && !loadingChat.peek()) || queue.peek().length) return
      // A history request can be superseded. A live turn must finish first.
      if (loadingChat.peek()) busy.value = false
      select(key)
      void inputs.selected?.(key).catch(() => {
        if (id.peek() === key)
          error.value = 'Could not save the chat selection.'
      })
    },
    cancel() {
      edits.abort()
      try {
        if (turn && socket?.readyState === 1)
          socket.send(JSON.stringify({ type: 'system', command: 'cancel' }))
      } catch {
        error.value = 'Connection lost. Check the last reply before resending.'
        disconnected.value = true
      } finally {
        close()
      }
    },
    dispose() {
      disposed = true
      edits.abort()
      close()
    },
  }
}
export type Conversation = ReturnType<typeof conversation>
