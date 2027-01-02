import type { PromptAttachments } from '@src/lib/composer/registry/contract'
import { attachments } from '@src/lib/zookeeper/attachments'
import { signal, effect } from '@preact/signals-core'
import {
  conversation,
  type Conversation,
  type ConversationInputs,
} from '@src/lib/zookeeper/conversation'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import {
  matchesChatProject,
  type ChatProject,
} from '@src/lib/zookeeper/registry/chatNavigation'
import { isRecord, isArray } from '@src/lib/utils'
import {
  parseResourceName,
  type ResourceDirectory,
} from '@src/lib/resources/directory'

export type Destination = { project: ChatProject } & (
  | {
      prompt: string
      prepared?: string
      files?: readonly File[]
      initialTitle?: string
    }
  | { id: string }
)
export type Recent = {
  project: ChatProject
  projectName?: string
  title: string
  id: string
  updated: number
}

function projectKey(ref: ChatProject) {
  return ref.kind === 'cloud' ? 'cloud:' + ref.id : 'local:' + ref.path
}

/** Store pointers and labels in the user's environment. The server owns messages. */
export function recentChats(
  directory: Pick<ResourceDirectory, 'read' | 'write'>
) {
  const rows = signal<Recent[]>([])
  const name = parseResourceName('recent.json')
  let writes = Promise.resolve()
  // No entry means this device has no preference. Null records New chat,
  // even if project.toml still lists a conversation from another device.
  const active = parseResourceName('active.json')
  const choices = new Map<string, string | null>()
  let loaded: Promise<void> | undefined
  async function readChoices() {
    if (active instanceof Error) return
    const raw = await directory.read(active)
    if (!raw) return
    const data: unknown = JSON.parse(raw)
    if (!isRecord(data)) return
    for (const [key, id] of Object.entries(data)) {
      if (id === null || (typeof id === 'string' && id.length))
        choices.set(key, id)
    }
  }
  function loadChoices() {
    return (loaded ??= readChoices().catch((error) => {
      loaded = undefined
      return Promise.reject(error)
    }))
  }
  function select(project: ChatProject, id: string | null) {
    const save = async () => {
      await loadChoices()
      if (active instanceof Error) return Promise.reject(active)
      const key = projectKey(project)
      if (choices.get(key) === id) return
      // A failed write must not make a retry look like a saved selection.
      await directory.write(
        active,
        JSON.stringify({ ...Object.fromEntries(choices), [key]: id })
      )
      choices.set(key, id)
    }
    const next = writes.then(save, save)
    writes = next
    return next
  }
  const ready = (async () => {
    if (name instanceof Error) return
    const saved = await directory.read(name)
    if (!saved) return
    const data: unknown = JSON.parse(saved)
    if (!isArray(data)) return
    const items: Recent[] = []
    for (const row of data) {
      if (
        !isRecord(row) ||
        typeof row.title !== 'string' ||
        typeof row.id !== 'string' ||
        typeof row.updated !== 'number' ||
        !isRecord(row.project)
      )
        continue
      const p = row.project
      const project: ChatProject | undefined =
        p.kind === 'local' && typeof p.path === 'string'
          ? { kind: p.kind, path: p.path }
          : p.kind === 'cloud' && typeof p.id === 'string'
            ? { kind: p.kind, id: p.id }
            : undefined
      if (project)
        items.push({
          project,
          ...(typeof row.projectName === 'string'
            ? { projectName: row.projectName }
            : {}),
          id: row.id,
          title: row.title,
          updated: row.updated,
        })
    }
    rows.value = items
  })()
  return {
    rows,
    ready,
    select,
    async selected(project: ChatProject) {
      await writes.catch(() => undefined)
      await loadChoices()
      return choices.get(projectKey(project))
    },
    remember(item: Recent) {
      const save = async () => {
        await ready
        if (name instanceof Error) return Promise.reject(name)
        const previous = rows.peek()
        const title =
          previous.find((row) => row.id === item.id)?.title ?? item.title
        rows.value = [
          { ...item, title },
          ...previous.filter((row) => row.id !== item.id),
        ].slice(0, 100)
        await directory.write(name, JSON.stringify(rows.peek()))
      }
      const next = writes.then(save, save)
      writes = next
      return next
    },
  }
}

/** A project opening keeps the conversation while its Area is hidden. An
 * account or provider change disposes the whole collection, including sockets. */
export function chats(
  bind: (opening: OpenProjectSession) => ConversationInputs,
  onBusy: (value: boolean) => void
) {
  let disposed = false
  const sessions = signal(new Map<OpenProjectSession, Conversation>())

  const working = new Set<Conversation>()
  const answering = new Set<Conversation>()
  const generating = signal(false)
  function get(opening: OpenProjectSession) {
    const existing = sessions.peek().get(opening)
    if (existing) return existing
    const chat = conversation(bind(opening))
    // An Area effect can run after its account or project has closed.
    if (disposed || opening.signal.aborted) {
      chat.dispose()
      return chat
    }
    sessions.value = new Map(sessions.peek()).set(opening, chat)
    const stop = effect(() => {
      if (chat.busy.value) working.add(chat)
      else working.delete(chat)
      if (chat.answering.value) answering.add(chat)
      else answering.delete(chat)
      generating.value = answering.size > 0
      onBusy(working.size > 0)
    })
    function release() {
      opening.signal.removeEventListener('abort', release)
      stop()
      answering.delete(chat)
      generating.value = answering.size > 0
      working.delete(chat)
      onBusy(working.size > 0)
      const remaining = new Map(sessions.peek())
      remaining.delete(opening)
      sessions.value = remaining
      cleanup.delete(release)
      chat.dispose()
    }

    cleanup.add(release)
    opening.signal.addEventListener('abort', release, { once: true })
    return chat
  }
  const cleanup = new Set<() => void>()
  function ask(
    opening: OpenProjectSession,
    text: string,
    {
      files = [],
      newChat = false,
      references,
      prepared,
    }: {
      files?: readonly File[]
      newChat?: boolean
      references?: PromptAttachments['references']
      prepared?: string
    } = {}
  ) {
    if (disposed || opening.signal.aborted)
      return new Error('The destination project is no longer active.')
    const chat = get(opening)
    if (chat.busy.peek())
      return new Error('Wait for the current reply to finish.')
    if (newChat && chat.id.peek()) {
      if (chat.queue.peek().length)
        return new Error('Finish queued messages first.')
      chat.select()
    }
    if (chat.draft.peek() || attachments(chat.draft).peek().length)
      return new Error('Finish your unsent message first.')
    attachments(chat.draft).value = files
    chat.draft.value = text
    chat.send(undefined, references, prepared)
    return undefined
  }
  return {
    get,
    // Reading Chats alone must never start a socket or restore a transcript.
    existing: (opening: OpenProjectSession) => sessions.value.get(opening),
    generating,
    ask,
    deliver(opening: OpenProjectSession | undefined, request: Destination) {
      if (
        disposed ||
        !opening ||
        opening.signal.aborted ||
        !matchesChatProject(opening.project.peek(), request.project)
      )
        return new Error('The destination project is no longer active.')
      if ('prompt' in request) return ask(opening, request.prompt, request)
      const chat = get(opening)
      if (chat.id.peek() === request.id) return
      if (chat.busy.peek() && !chat.loadingChat.peek())
        return new Error('Stop the current reply before opening another chat.')
      chat.select(request.id)
      return undefined
    },
    dispose() {
      disposed = true
      for (const release of cleanup) release()
    },
  }
}

export function groupChats(rows: Iterable<Recent>, query: string) {
  const groups = new Map<string, { name: string; items: Recent[] }>()
  const term = query.trim().toLowerCase()
  for (const item of rows) {
    const ref = item.project
    const key = projectKey(ref)
    const name =
      item.projectName ??
      (ref.kind === 'cloud'
        ? 'Cloud project'
        : (ref.path.split(/[\\/]/).at(-1) ?? ref.path))
    if (
      !name.toLowerCase().includes(term) &&
      !item.title.toLowerCase().includes(term)
    )
      continue
    const group = groups.get(key) ?? { name, items: [] }
    group.items.push(item)
    groups.set(key, group)
  }
  return groups
}
