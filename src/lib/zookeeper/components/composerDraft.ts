import { useSignals } from '@preact/signals-react/runtime'
import { useApp } from '@src/lib/boot'
import { createLocalDraft } from '@src/lib/zookeeper/composerDrafts'
import { composerDraftService } from '@src/lib/zookeeper/registry/drafts'
import { useMemo, useSyncExternalStore } from 'react'

export function useComposerDraft(conversation?: string) {
  useSignals()
  const drafts = useApp().registry.optional(composerDraftService)?.current.value
  const draft = useMemo(
    () =>
      drafts && conversation ? drafts.get(conversation) : createLocalDraft(),
    [drafts, conversation]
  )
  const text = useSyncExternalStore(draft.subscribe, draft.text)
  const attachments = useSyncExternalStore(draft.subscribe, draft.attachments)
  return { draft, text, attachments }
}
