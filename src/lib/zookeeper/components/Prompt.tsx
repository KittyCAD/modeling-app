import { attachments } from '@src/lib/zookeeper/attachments'
import type { Signal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { useEffect, useMemo, Suspense } from 'react'
import { useLaunchRequest } from '@src/lib/navigation/routeInputs'
import { promptLaunch } from '@src/lib/zookeeper/registry/launch'
import { useApp } from '@src/lib/boot'
import { useFileDraft } from '@src/lib/composer/attachments'
import {
  inlineComposerService,
  type ComposerAction,
  type ComposerDestination,
  type ComposerShortcut,
} from '@src/lib/composer/registry/contract'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'

export function Prompt({
  draft,
  send,
  cancel,
  queue,
  disabled,
  active,
  shortcuts,
  destination,
}: {
  draft: Signal<string>
  send: ComposerAction['run']
  cancel?: () => void
  queue?: boolean
  disabled?: boolean
  active?: EditorAreaGroup
  shortcuts?: readonly ComposerShortcut[]
  destination: ComposerDestination
}) {
  useSignals()
  const { Input } = useApp().registry.required(inlineComposerService)
  const launch = useLaunchRequest(promptLaunch)
  useEffect(() => {
    if (!disabled && !cancel && launch?.consume() && !draft.peek())
      draft.value = launch.request.prompt
  }, [draft, disabled, cancel, launch])
  // Switching drafts releases the microphone and any pending command form.
  const { identity, selection } = useMemo(
    () => ({ identity: crypto.randomUUID(), selection: attachments(draft) }),
    [draft]
  )
  const items = selection.value.map((file) => ({ file, isPastedText: false }))
  const files = useFileDraft({
    owner: draft,
    items,
    setItems(update) {
      const next = typeof update === 'function' ? update(items) : update
      selection.value = next.map((item) => item.file)
    },
  })
  return (
    <Suspense fallback={null}>
      <Input
        key={identity}
        surface="conversation"
        label="Ask Zookeeper"
        testId="zookeeper-prompt"
        initialText={draft.peek()}
        draftText={draft.value}
        onDraftChange={(text) => {
          draft.value = text
        }}
        placeholder={queue ? 'Queue a follow-up…' : 'Search or ask'}
        shortcuts={shortcuts}
        destination={destination}
        attachmentContext={() => active}
        fileDraft={files}
        stop={cancel ? { run: cancel } : undefined}
        disabled={disabled}
        onSubmit={(message, payload) => {
          if (cancel && (!queue || payload?.files.length))
            return Promise.reject(
              new Error(
                'Wait for the current reply before sending this message.'
              )
            )
          return send(message.trim() || 'Review the attached files.', payload)
        }}
      />
    </Suspense>
  )
}
