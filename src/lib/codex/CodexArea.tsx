import type { ReadonlySignal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { useEffect, useMemo, useRef } from 'react'
import { ActionButton } from '@src/components/ActionButton'
import { CodeDiffView } from '@src/components/CodeDiffView'
import { reportRejection } from '@src/lib/trap'
import { useResolvedTheme } from '@src/hooks/useResolvedTheme'
import { createChat, currentFile, reviewBlocker } from '@src/lib/codex/chat'
import { desktopCodex } from '@src/lib/codex/ipc'
import type { DiagnosticReader } from '@src/lib/editorProblems/registry/contract'
import type { ProjectAreaProps } from '@src/lib/workspaces/registry/contract'

type Props = ProjectAreaProps & {
  lifetime: AbortSignal
  diagnostics: ReadonlySignal<DiagnosticReader>
}

export default function CodexArea({
  opening,
  active,
  diagnostics,
  lifetime,
}: Props) {
  useSignals()
  const project = opening.project.value
  const cwd = project.contents.path
  const chat = useMemo(
    () => createChat(opening, desktopCodex(cwd), lifetime),
    [opening, cwd, lifetime]
  )
  useEffect(() => chat.stop, [chat])
  const theme = useResolvedTheme()
  const end = useRef<HTMLDivElement>(null)
  const file = currentFile(opening, active)
  const messages = chat.messages.value
  const chats = chat.chats.value
  const pending = chat.pending.value
  const edit = chat.proposal.value
  const blocker = edit && reviewBlocker(opening, active, edit)
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'nearest' })
  }, [messages, pending, edit])

  if (project.storage || project.version)
    return (
      <p className="m-auto p-4 text-sm text-2">
        Open a local project to use Codex.
      </p>
    )

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col overflow-auto bg-default text-sm">
      <header className="flex flex-wrap items-center justify-between gap-1 border-b b-4/50 px-2 py-1">
        <ActionButton
          Element="button"
          variant="ghost"
          size="sm"
          disabled={!!pending || !!edit}
          onClick={() => {
            if (chats) chat.chats.value = undefined
            else chat.list().catch(reportRejection)
          }}
        >
          {chats ? 'Back to chat' : 'Recent chats'}
        </ActionButton>
        <ActionButton
          Element="button"
          variant="secondary"
          size="sm"
          disabled={!!pending || !!edit}
          onClick={chat.reset}
        >
          New chat
        </ActionButton>
      </header>
      <div className="min-h-32 flex-1 select-text overflow-auto p-3 [overflow-wrap:anywhere]">
        {chats ? (
          <div className="flex flex-col gap-1">
            <h3 className="mb-2 text-xs font-medium text-2">
              Recent chats in this project
            </h3>
            {!chats.length && <p>No saved Codex chats yet.</p>}
            {chats.map((item) => (
              <button
                type="button"
                className="rounded px-2 py-2 text-left hover:bg-3/60"
                key={item.id}
                disabled={!!pending}
                onClick={() => {
                  chat.read(item.id).catch(reportRejection)
                }}
              >
                {item.title}
              </button>
            ))}
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {!messages.length && !pending && (
              <div className="my-4 space-y-2">
                <h3 className="font-medium">Ask Codex about this model</h3>
                <p className="text-2">
                  Codex uses your ChatGPT sign-in and can read local files.
                  Review edits here before applying them.
                </p>
                {file && !chat.draft.value && (
                  <ActionButton
                    Element="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      chat.draft.value = 'Which dimensions control this model?'
                    }}
                  >
                    Explain the dimensions
                  </ActionButton>
                )}
              </div>
            )}
            {messages.map((message, index) => (
              <div
                key={index}
                className={
                  message.role === 'user'
                    ? 'ml-4 self-end rounded-lg bg-3 px-3 py-2'
                    : ''
                }
              >
                {message.role === 'assistant' && (
                  <div className="mb-1 text-xs font-medium text-2">Codex</div>
                )}
                <div className="whitespace-pre-wrap">{message.text}</div>
              </div>
            ))}
            {pending?.kind === 'ask' && (
              <p className="ml-4 self-end whitespace-pre-wrap rounded-lg bg-3 px-3 py-2">
                {pending.prompt}
              </p>
            )}
            {edit && (
              <div className="min-w-0 space-y-2 rounded-md border b-4/50 p-2">
                <h3 className="font-medium">Review {edit.src}</h3>
                <CodeDiffView
                  beforeText={edit.before}
                  afterText={edit.after}
                  beforeLabel="Original"
                  afterLabel="Proposed"
                  language="kcl"
                  resolvedTheme={theme}
                  compact
                  vividChanges
                />
                {blocker && (
                  <p role="status" className="text-xs text-2">
                    {blocker}
                  </p>
                )}
                <div className="flex flex-wrap justify-end gap-2">
                  <ActionButton
                    Element="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => chat.resolve(active, false)}
                  >
                    Discard
                  </ActionButton>
                  <ActionButton
                    Element="button"
                    variant="primary"
                    size="sm"
                    disabled={!!blocker}
                    onClick={() => chat.resolve(active, true)}
                  >
                    Apply edit
                  </ActionButton>
                </div>
              </div>
            )}
            {chat.status.value && (
              <p role="status" className="text-xs text-2">
                {chat.status.value}
              </p>
            )}
          </div>
        )}
        <div ref={end} />
      </div>
      {chat.error.value && (
        <p role="alert" className="px-3 py-2 [overflow-wrap:anywhere]">
          {chat.error.value}
        </p>
      )}
      {pending ? (
        <div className="flex items-center justify-between border-t b-4/50 p-3">
          <span role="status">
            {pending.kind === 'ask'
              ? 'Codex is working...'
              : 'Loading chats...'}
          </span>
          <ActionButton
            Element="button"
            variant="secondary"
            size="sm"
            onClick={chat.stop}
          >
            Stop
          </ActionButton>
        </div>
      ) : (
        !chats &&
        !edit && (
          <form
            className="m-2 flex flex-col gap-2 rounded-lg border b-4 bg-2 p-2 focus-within:outline focus-within:outline-primary"
            onSubmit={(event) => {
              event.preventDefault()
              chat.ask(active, diagnostics.value)?.catch(reportRejection)
            }}
          >
            <textarea
              aria-label="Message Codex"
              placeholder="Ask a question or describe a change"
              rows={3}
              className="w-full resize-none border-0 bg-transparent p-1 text-sm outline-none"
              value={chat.draft.value}
              onChange={(event) => {
                chat.draft.value = event.target.value
              }}
            />
            <div className="flex items-center justify-between gap-2">
              <span className="min-w-0 text-xs text-2 [overflow-wrap:anywhere]">
                {file
                  ? 'Sends ' + file + ' and its diagnostics to Codex.'
                  : 'Select a KCL file to send a message.'}
              </span>
              <ActionButton
                Element="button"
                type="submit"
                variant="primary"
                size="sm"
                disabled={!file || !chat.draft.value.trim()}
              >
                Send
              </ActionButton>
            </div>
          </form>
        )
      )}
    </div>
  )
}
