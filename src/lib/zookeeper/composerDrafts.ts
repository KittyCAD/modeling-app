import { toProjectRelativePath } from '@src/lib/paths'
import type { Text } from '@codemirror/state'
import type {
  BinaryProblem,
  Problem,
} from '@src/lib/editorProblems/registry/contract'
import {
  batch,
  effect,
  signal,
  type Signal,
  type ReadonlySignal,
} from '@preact/signals-core'
import { isArray, isRecord } from '@src/lib/utils'
import {
  conversationKey,
  type HomePrompt,
} from '@src/lib/zookeeper/registry/contract'
import type { ZookeeperSessionController } from '@src/lib/zookeeper/registry/controller'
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

export function binaryProblemPrompt(problem: BinaryProblem, root: string) {
  const file = toProjectRelativePath(root, problem.path)
  return [
    `Please investigate why ${file} could not be decoded and suggest how to recover it. Preserve the original file.`,
    `- ${problem.severity} - ${problem.message}`,
  ].join('\n')
}

export function problemPrompt(
  file: string,
  doc: Text,
  problems: readonly Problem[],
  root: string
) {
  const lines = problems.map(({ from, message, severity, origin }) => {
    const offset = origin?.from ?? from
    const line = (origin?.doc ?? doc).lineAt(offset)
    const path = origin ? toProjectRelativePath(root, origin.path) + ':' : ''
    return `- ${severity} at ${path}${line.number}:${offset - line.from + 1} - ${message}`
  })
  return [`Please fix these problems in ${file}.`, ...lines].join('\n')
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
        entry.text.trim().length > 0 &&
        typeof entry.updatedAt === 'number' &&
        (entry.projectPath === undefined ||
          typeof entry.projectPath === 'string')
    )
  } catch {
    return []
  }
}

interface DraftStore {
  active: boolean
  prefix?: string
  prompts: Signal<FirstPrompt[]>
}

export function createComposerDrafts(userId?: string) {
  const prefix = userId ? 'zds.zookeeper.user.' + userId + '.' : undefined
  const store: DraftStore = {
    active: true,
    prefix,
    prompts: signal(prefix ? loadFirstPrompts(prefix + 'firstPrompts') : []),
  }
  const drafts = new Map<string, ReturnType<typeof createDraft>>()
  const firstPrompts: ReadonlySignal<readonly FirstPrompt[]> = store.prompts

  function entry(conversation: string) {
    const existing = drafts.get(conversation)
    if (existing) return existing
    const draft = createDraft(store, conversation)
    drafts.set(conversation, draft)
    return draft
  }

  function get(conversation: string) {
    return entry(conversation).draft
  }

  function moveDraft(from: string, to: string) {
    if (!store.active || from === to) return
    const { draft: source, reminder } = entry(from)
    if (!source.text().trim() && !source.attachments().length) return
    const { draft: destination, reminder: target } = entry(to)
    batch(() => {
      if (reminder.count) target.count = reminder.count
      destination.setText(source.text(), source.cursor())
      destination.setAttachments(source.attachments())
      source.setText('')
      source.setAttachments([])
    })
  }

  function moveFirstPrompt(from: string | undefined, to: string | undefined) {
    moveDraft(firstPromptKey(from), firstPromptKey(to))
  }

  function moveFollowUp(from: string, to: string) {
    if (!store.active) return
    const destination = get(to)
    if (destination.text() || destination.attachments().length) return
    moveDraft(from, to)
  }

  // The pane can close while the socket assigns a chat ID. Watch only
  // the controller that owns the queued first send, even across remounts.
  const waiting = new WeakSet<ZookeeperSessionController>()
  function followFirstSend(controller: ZookeeperSessionController) {
    if (waiting.has(controller) || !store.active) return
    waiting.add(controller)
    effect(function () {
      const id = controller.currentConversationId.value
      const queued =
        controller.queue.value.length > 0 && !controller.isClearingChat.value
      if (store.active && queued && !id) return
      this.dispose()
      waiting.delete(controller)
      if (queued && id)
        moveFollowUp(
          firstPromptKey(controller.projectPath),
          conversationKey(controller.projectPath, id)
        )
    })
  }

  function restoreHomePrompt({ projectPath, text, attachments }: HomePrompt) {
    if (!store.active) return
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
    drafts: {
      get,
      firstPrompts,
      moveFirstPrompt,
      restoreHomePrompt,
      moveFollowUp,
      followFirstSend,
    },
    dispose(stopDictation: (owner: object) => void) {
      store.active = false
      for (const { draft } of drafts.values()) stopDictation(draft)
      drafts.clear()
    },
  }
}

export function createLocalDraft() {
  return createDraft({ active: true, prompts: signal<FirstPrompt[]>([]) }).draft
}

function createDraft(store: DraftStore, conversation?: string) {
  const { prefix, prompts } = store
  const first = conversation ? firstPromptOwner(conversation) : undefined
  const key =
    prefix && conversation ? prefix + 'draft.' + conversation : undefined
  let text = ''
  let insertion: { prefix: string; suffix: string; prior: string } | undefined
  let cursor: number | undefined
  let attachments: Attachment[] = []
  // Only a reminder survives reload. Files stay in memory.
  const pasteCountKey = key + '.pasteCount'
  const reminder = { count: 0 }
  if (key) {
    try {
      if (sessionStorage.getItem(key) === 'paste') {
        const count = Number(sessionStorage.getItem(pasteCountKey))
        reminder.count = Number.isSafeInteger(count) && count > 1 ? count : 1
      }
    } catch {
      // Storage can be disabled.
    }
  }
  function syncPasteMarker(dismiss = false) {
    if (!key || !store.active) return
    const pasted = attachments.filter((item) => item.isPastedText).length
    // A moved draft must save its reminder under the new project key.
    if (dismiss || pasted >= reminder.count || (!text && !attachments.length))
      reminder.count = 0
    const count = reminder.count || pasted
    try {
      if (count) sessionStorage.setItem(key, 'paste')
      else sessionStorage.removeItem(key)
      if (count > 1) sessionStorage.setItem(pasteCountKey, String(count))
      else sessionStorage.removeItem(pasteCountKey)
    } catch {
      // The live draft is still usable.
    }
  }
  const listeners = new Set<() => void>()
  // Creating a project can outlive the Home pane. Keep its progress and
  // outcome with this draft, never in storage or on another account.
  const projectActivity = signal<{
    kind: 'working' | 'error'
    message: string
  }>()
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
    if (!store.active) return
    projectActivity.value = undefined
    if (first) {
      const remaining = prompts
        .peek()
        .filter((entry) => entry.projectPath !== first.projectPath)
      if (text.trim() || attachments.length)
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
        const saved = prompts.peek().filter((entry) => entry.text.trim())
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
  const draft = {
    projectActivity,
    subscribe(this: void, listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    text: () => text,
    cursor: () => cursor,
    startSpeech(start: number, end: number) {
      // Textarea selection offsets count each line break as one character.
      const value = text.replace(/\r\n?/g, '\n')
      insertion = {
        prefix: value.slice(0, start),
        prior: value.slice(start, end),
        suffix: value.slice(end),
      }
    },
    insertSpeech(words: string, final: boolean) {
      if (!insertion || (!words && final)) return
      const { prefix, suffix } = insertion
      const left = prefix && !/\s$/.test(prefix) && words ? ' ' : ''
      const right = suffix && !/^\s/.test(suffix) && words ? ' ' : ''
      const spoken = prefix + left + (words || insertion.prior)
      if (!words && text === spoken + suffix) return
      this.setText(spoken + right + suffix, spoken.length)
      if (final) this.startSpeech(spoken.length, spoken.length)
    },
    missingPaste: () => reminder.count > 0,
    dismissMissingPaste(this: void) {
      if (!reminder.count) return
      syncPasteMarker(true)
      for (const listener of listeners) listener()
    },
    attachments: () => attachments,
    setText(this: void, next: SetStateAction<string>, position?: number) {
      cursor = position
      text = typeof next === 'function' ? next(text) : next
      notify()
    },
    setAttachments(this: void, next: SetStateAction<Attachment[]>) {
      attachments = typeof next === 'function' ? next(attachments) : next
      syncPasteMarker()
      notify()
    },
  }
  return { draft, reminder }
}

function firstPromptOwner(key: string) {
  if (!key.startsWith('["') || !key.endsWith(',null]')) return
  const owner: unknown = JSON.parse(key)
  if (isArray(owner) && typeof owner[0] === 'string') {
    return { projectPath: owner[0] || undefined }
  }
}
