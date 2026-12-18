import {
  batch,
  computed,
  signal,
  type Signal,
  type ReadonlySignal,
} from '@preact/signals-core'
import { isArray, isRecord } from '@src/lib/utils'
import { conversationKey } from '@src/lib/zookeeper/registry/contract'
import {
  useSyncExternalStore,
  useMemo,
  useRef,
  type SetStateAction,
} from 'react'

type Attachment = { file: File; isPastedText: boolean }

interface FirstPrompt {
  projectPath?: string
  text: string
  updatedAt: number
}

export function firstPromptKey(projectPath?: string) {
  return conversationKey(projectPath ?? '')
}

function loadFirstPrompts(storageKey: string): FirstPrompt[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
    if (!isArray(stored)) return []
    return stored.filter(
      (entry): entry is FirstPrompt =>
        isRecord(entry) &&
        typeof entry.text === 'string' &&
        entry.text.length > 0 &&
        typeof entry.updatedAt === 'number' &&
        (entry.projectPath === undefined ||
          typeof entry.projectPath === 'string')
    )
  } catch {
    return []
  }
}

interface DraftStore {
  userId?: string
  prefix?: string
  prompts: Signal<FirstPrompt[]>
  drafts: Map<string, ReturnType<typeof createDraft>>
}

function newStore(userId?: string): DraftStore {
  const prefix = userId ? 'zds.zookeeper.user.' + userId + '.' : undefined
  return {
    userId,
    prefix,
    prompts: signal(prefix ? loadFirstPrompts(prefix + 'firstPrompts') : []),
    drafts: new Map(),
  }
}

const current = signal(newStore())
export const firstPrompts: ReadonlySignal<readonly FirstPrompt[]> = computed(
  () => current.value.prompts.value
)

export function draftAccount() {
  return current.peek().userId
}

export function setComposerDraftUser(userId?: string) {
  if (draftAccount() !== userId) current.value = newStore(userId)
}

const subscribeStore = (notify: () => void) => current.subscribe(notify)
const readStore = () => current.peek()

function createDraft(store: DraftStore, conversation?: string) {
  const { prefix, prompts } = store
  const first = conversation ? firstPromptOwner(conversation) : undefined
  const key =
    prefix && conversation ? prefix + 'draft.' + conversation : undefined
  let text = ''
  let insertion: { prefix: string; suffix: string } | undefined
  let cursor: number | undefined
  let attachments: Attachment[] = []
  const listeners = new Set<() => void>()
  if (first) {
    text =
      prompts.peek().find((entry) => entry.projectPath === first.projectPath)
        ?.text ?? ''
  } else if (key) {
    try {
      text = localStorage.getItem(key) ?? ''
    } catch {
      // Keep an in-memory draft when storage is unavailable.
    }
  }
  function notify() {
    // A pending send or transcript can finish after this account has signed out.
    if (store !== current.peek()) return
    if (first) {
      const remaining = prompts
        .peek()
        .filter((entry) => entry.projectPath !== first.projectPath)
      if (text || attachments.length)
        remaining.unshift({
          projectPath: first.projectPath,
          text,
          updatedAt: Date.now(),
        })
      prompts.value = remaining
    }
    try {
      if (first && prefix) {
        const storageKey = prefix + 'firstPrompts'
        const saved = prompts.peek().filter((entry) => entry.text)
        if (saved.length)
          localStorage.setItem(storageKey, JSON.stringify(saved))
        else localStorage.removeItem(storageKey)
      } else if (key) {
        if (text) localStorage.setItem(key, text)
        else localStorage.removeItem(key)
      }
    } catch {
      // The live draft remains usable even if storage is unavailable or full.
    }
    for (const listener of listeners) listener()
  }
  return {
    subscribe(this: void, listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    text: () => text,
    cursor: () => cursor,
    startSpeech(start: number, end: number) {
      insertion = {
        prefix: text.slice(0, start),
        suffix: text.slice(end),
      }
    },
    insertSpeech(words: string, final: boolean) {
      if (!insertion || !words) return
      const { prefix, suffix } = insertion
      const left = prefix && !/\s$/.test(prefix) && words ? ' ' : ''
      const right = suffix && !/^\s/.test(suffix) && words ? ' ' : ''
      const spoken = prefix + left + words
      this.setText(spoken + right + suffix, spoken.length)
      if (final) this.startSpeech(spoken.length, spoken.length)
    },
    attachments: () => attachments,
    setText(this: void, next: SetStateAction<string>, position?: number) {
      cursor = position
      text = typeof next === 'function' ? next(text) : next
      notify()
    },
    setAttachments(this: void, next: SetStateAction<Attachment[]>) {
      attachments = typeof next === 'function' ? next(attachments) : next
      notify()
    },
  }
}

function sharedDraft(conversation: string, store = current.peek()) {
  const existing = store.drafts.get(conversation)
  if (existing) return existing
  const draft = createDraft(store, conversation)
  store.drafts.set(conversation, draft)
  return draft
}

function firstPromptOwner(key: string) {
  if (!key.startsWith('["') || !key.endsWith(',null]')) return
  const owner: unknown = JSON.parse(key)
  if (isArray(owner) && typeof owner[0] === 'string') {
    return { projectPath: owner[0] || undefined }
  }
}

export function moveFirstPrompt(
  from: string | undefined,
  to: string | undefined
) {
  if (from === to) return
  const source = sharedDraft(firstPromptKey(from))
  if (!source.text() && !source.attachments().length) return
  const destination = sharedDraft(firstPromptKey(to))
  batch(() => {
    destination.setText(source.text())
    destination.setAttachments(source.attachments())
    source.setText('')
    source.setAttachments([])
  })
}

function useDraftHandle(conversation?: string) {
  const store = useSyncExternalStore(subscribeStore, readStore)
  return useMemo(
    () =>
      conversation ? sharedDraft(conversation, store) : createDraft(store),
    [conversation, store]
  )
}

export function useComposerPrompt(conversation?: string) {
  const draft = useDraftHandle(conversation)
  const field = useRef<HTMLTextAreaElement>(null)
  return { draft, field, persistent: !!conversation }
}

export type ComposerPrompt = ReturnType<typeof useComposerPrompt>

export function useComposerDraft(conversation?: string) {
  return useDraftSnapshot(useDraftHandle(conversation))
}

export function useDraftSnapshot(draft: ComposerPrompt['draft']) {
  const text = useSyncExternalStore(draft.subscribe, draft.text)
  const attachments = useSyncExternalStore(draft.subscribe, draft.attachments)
  return { draft, text, attachments }
}
