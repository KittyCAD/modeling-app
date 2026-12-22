import { batch, signal, type ReadonlySignal } from '@preact/signals-core'
import * as Schema from 'effect/Schema'
import { isArray } from '@src/lib/utils'
import {
  conversationKey,
  type HomePrompt,
} from '@src/lib/zookeeper/registry/contract'
import type { SetStateAction } from 'react'

type Attachment = { file: File; isPastedText: boolean }

export interface DraftRequest {
  key: string
  projectPath?: string
}

export interface FirstPrompt {
  projectPath?: string
  text: string
  updatedAt: number
}

export function firstPromptKey(projectPath?: string) {
  return conversationKey(projectPath ?? '')
}

export const SavedDraft = Schema.Struct({
  key: Schema.String,
  text: Schema.String,
  updatedAt: Schema.Number,
})
export type SavedDraft = typeof SavedDraft.Type

export function createComposerDrafts(save?: (entry: SavedDraft) => void) {
  let active = true
  const prompts = signal<FirstPrompt[]>([])
  const drafts = new Map<string, ReturnType<typeof createDraft>>()
  const firstPrompts: ReadonlySignal<readonly FirstPrompt[]> = prompts

  function ensure(key: string) {
    const existing = drafts.get(key)
    if (existing) return existing
    const first = firstPromptOwner(key)
    const draft = createDraft((text, hasFiles, updatedAt, persist) => {
      if (!active) return
      if (first) {
        const remaining = prompts
          .peek()
          .filter((entry) => entry.projectPath !== first.projectPath)
        if (text.trim() || hasFiles)
          remaining.push({ ...first, text, updatedAt })
        prompts.value = remaining.sort((a, b) => b.updatedAt - a.updatedAt)
      }
      if (persist)
        save?.({ key, text: first && !text.trim() ? '' : text, updatedAt })
    })
    drafts.set(key, draft)
    return draft
  }
  function get(key: string) {
    return ensure(key).handle
  }

  function moveFirstPrompt(from: string | undefined, to: string | undefined) {
    if (!active || from === to) return
    const source = get(firstPromptKey(from))
    if (!source.text().trim() && !source.attachments().length) return
    const destination = get(firstPromptKey(to))
    batch(() => {
      destination.setText(source.text())
      destination.setAttachments(source.attachments())
      source.setText('')
      source.setAttachments([])
    })
  }

  function restoreHomePrompt({ projectPath, text, attachments }: HomePrompt) {
    if (!active) return
    const home = get(firstPromptKey())
    const project = get(firstPromptKey(projectPath))
    if (project.text() || project.attachments().length) return
    const files = home.attachments()
    if (
      home.text() === text &&
      files.length === attachments.length &&
      files.every(({ file }, index) => file === attachments[index])
    ) {
      moveFirstPrompt(undefined, projectPath)
      return
    }
    // Home may already contain the user's next design.
    batch(() => {
      project.setText(text)
      project.setAttachments(
        attachments.map((file) => ({ file, isPastedText: false }))
      )
    })
  }

  return {
    drafts: { get, firstPrompts, moveFirstPrompt, restoreHomePrompt },
    restore(this: void, entries: SavedDraft[]) {
      if (!active) return
      batch(() => {
        for (const entry of entries) ensure(entry.key).restore(entry)
      })
    },
    dispose(stopDictation: (owner: object) => void) {
      active = false
      for (const draft of drafts.values()) stopDictation(draft.handle)
      drafts.clear()
    },
  }
}

export function createLocalDraft() {
  return createDraft().handle
}

function createDraft(
  change?: (
    text: string,
    hasFiles: boolean,
    updatedAt: number,
    persist: boolean
  ) => void
) {
  let edited = false
  let text = ''
  let insertion: { prefix: string; suffix: string } | undefined
  let cursor: number | undefined
  let attachments: Attachment[] = []
  const listeners = new Set<() => void>()
  function notify(persist: boolean, updatedAt = Date.now()) {
    change?.(text, attachments.length > 0, updatedAt, persist)
    for (const listener of listeners) listener()
  }
  const handle = {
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
      edited = true
      text = typeof next === 'function' ? next(text) : next
      notify(true)
    },
    setAttachments(this: void, next: SetStateAction<Attachment[]>) {
      attachments = typeof next === 'function' ? next(attachments) : next
      notify(false)
    },
  }
  return {
    handle,
    restore(entry: SavedDraft) {
      // Even clearing the field while the file loads is an intentional edit.
      if (edited) return
      text = entry.text
      notify(false, entry.updatedAt)
    },
  }
}

function firstPromptOwner(key: string) {
  if (!key.startsWith('["') || !key.endsWith(',null]')) return
  let owner: unknown
  try {
    owner = JSON.parse(key)
  } catch {
    return
  }
  if (isArray(owner) && typeof owner[0] === 'string') {
    return { projectPath: owner[0] || undefined }
  }
}
