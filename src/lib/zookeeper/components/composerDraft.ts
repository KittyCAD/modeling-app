import { useSignals } from '@preact/signals-react/runtime'
import { useApp } from '@src/lib/boot'
import { createLocalDraft } from '@src/lib/zookeeper/composerDrafts'
import { composerDraftService } from '@src/lib/zookeeper/registry/drafts'
import { useMemo, useRef, useSyncExternalStore } from 'react'

function useDraftHandle(conversation?: string) {
  useSignals()
  const drafts = useApp().registry.optional(composerDraftService)?.current.value
  return useMemo(
    () =>
      drafts && conversation ? drafts.get(conversation) : createLocalDraft(),
    [drafts, conversation]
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
