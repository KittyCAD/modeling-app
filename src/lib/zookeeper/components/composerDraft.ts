import { useSyncExternalStore, useState, type SetStateAction } from 'react'

type Attachment = { file: File; isPastedText: boolean }
const drafts = new Map<string, ReturnType<typeof createDraft>>()

function createDraft(key?: string) {
  let text = ''
  let insertion: { prefix: string; suffix: string } | undefined
  let cursor: number | undefined
  let attachments: Attachment[] = []
  const listeners = new Set<() => void>()
  if (key) {
    try {
      text = localStorage.getItem(key) ?? ''
    } catch {
      // Keep an in-memory draft when storage is unavailable.
    }
  }
  function notify() {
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
      if (key) {
        try {
          if (text) localStorage.setItem(key, text)
          else localStorage.removeItem(key)
        } catch {
          // The live draft remains usable even if the storage quota is full.
        }
      }
      notify()
    },
    setAttachments(this: void, next: SetStateAction<Attachment[]>) {
      attachments = typeof next === 'function' ? next(attachments) : next
      notify()
    },
  }
}

export function useComposerDraft(conversation?: string) {
  const [local] = useState(() => createDraft())
  let draft = local
  if (conversation) {
    const key = 'zds.zookeeper.draft.' + conversation
    draft = drafts.get(key) ?? createDraft(key)
    drafts.set(key, draft)
  }
  const text = useSyncExternalStore(draft.subscribe, draft.text)
  const attachments = useSyncExternalStore(draft.subscribe, draft.attachments)
  return { draft, text, attachments }
}
