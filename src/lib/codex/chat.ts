import { isolateHistory } from '@codemirror/commands'
import { signal } from '@preact/signals-core'
import type { Chat, Message, Request, Run } from '@src/lib/codex/ipc'
import type { DiagnosticReader } from '@src/lib/editorProblems/registry/contract'
import { documentChanges } from '@src/lib/editors/changes'
import type {
  Editor,
  EditorAreaGroup,
} from '@src/lib/editors/registry/contract'
import { getRelativePathIfContained } from '@src/lib/paths'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'

type Proposal = { editor: Editor; src: string; before: string; after: string }

export function currentFile(
  opening: OpenProjectSession,
  group?: EditorAreaGroup
) {
  const project = opening.project.value
  const src = group?.editor.src.value
  if (
    project.storage ||
    project.version ||
    opening.signal.aborted ||
    !src ||
    !src.toLowerCase().endsWith('.kcl') ||
    group?.editor.signal.aborted
  )
    return
  return getRelativePathIfContained(project.contents.path, src)
}

export function reviewBlocker(
  opening: OpenProjectSession,
  group: EditorAreaGroup | undefined,
  edit: Proposal
) {
  const { editor, src, before } = edit
  if (group?.editor !== editor || currentFile(opening, group) !== src)
    return 'Return to the original file to apply this edit.'
  if (editor.readOnly.value || !opening.project.value.metadata.readWriteAccess)
    return 'The file is read-only.'
  if (editor.contents.value !== before)
    return 'The file has changed. Discard this edit and ask again.'
}

export function createChat(
  opening: OpenProjectSession,
  run: Run,
  lifetime: AbortSignal
) {
  const chats = signal<Chat[] | undefined>()
  const messages = signal<Message[]>([])
  const thread = signal<string | undefined>()
  const draft = signal('')
  const error = signal('')
  const status = signal('')
  const proposal = signal<Proposal | undefined>()
  const pending = signal<Request | undefined>()
  let controller: AbortController | undefined

  function stop() {
    controller?.abort()
    controller = undefined
    pending.value = undefined
  }

  async function send(request: Request, editor?: Editor) {
    if (
      pending.value ||
      proposal.value ||
      opening.signal.aborted ||
      lifetime.aborted
    )
      return
    const operation = new AbortController()
    controller = operation
    pending.value = request
    error.value = ''
    status.value = ''
    const signal = AbortSignal.any([operation.signal, opening.signal, lifetime])
    try {
      const result = await run(request, signal)
      if (signal.aborted) return
      if ('error' in result) {
        error.value = result.error
      } else if (result.kind === 'list') {
        chats.value = result.chats
      } else if (result.kind === 'read' && request.kind === 'read') {
        thread.value = request.threadId
        messages.value = result.messages
        chats.value = undefined
      } else if (result.kind === 'ask' && request.kind === 'ask' && editor) {
        draft.value = ''
        thread.value = result.threadId
        messages.value = [
          ...messages.value,
          { role: 'user', text: request.prompt },
          { role: 'assistant', text: result.text },
        ]
        const after = result.kcl?.replace(/\r\n?/g, '\n')
        if (after && after !== request.contents) {
          proposal.value = {
            editor,
            src: request.file,
            before: request.contents,
            after,
          }
        }
      }
    } catch {
      if (!signal.aborted)
        error.value = 'Could not reach Codex. Check the CLI and try again.'
    } finally {
      if (controller === operation) {
        pending.value = undefined
        controller = undefined
      }
    }
  }

  function ask(
    group: EditorAreaGroup | undefined,
    diagnostics: DiagnosticReader
  ) {
    const file = currentFile(opening, group)
    const prompt = draft.value.trim()
    if (!file || !group || !prompt) return
    const report = diagnostics(group)
    const problems =
      report.kind === 'text'
        ? report.problems
            .slice(0, 10)
            .map(
              (problem) =>
                problem.severity +
                ' at offset ' +
                problem.from +
                ': ' +
                problem.message
            )
        : []
    return send(
      {
        kind: 'ask',
        threadId: thread.value,
        prompt,
        file,
        contents: group.editor.contents.value,
        diagnostics: problems,
      },
      group.editor
    )
  }

  function resolve(group: EditorAreaGroup | undefined, apply: boolean) {
    const edit = proposal.value
    if (!edit || lifetime.aborted) return
    if (apply) {
      const blocker = reviewBlocker(opening, group, edit)
      if (blocker) {
        error.value = blocker
        return
      }
      edit.editor.dispatch({
        changes: documentChanges(edit.editor.state.doc, edit.after),
        annotations: isolateHistory.of('full'),
      })
      if (edit.editor.contents.value !== edit.after) {
        error.value = 'Studio could not apply this edit.'
        return
      }
    }
    error.value = ''
    status.value = apply
      ? 'Applied to ' + edit.src + '. Use Undo to revert.'
      : 'Edit discarded.'
    proposal.value = undefined
  }

  return {
    chats,
    messages,
    draft,
    error,
    status,
    proposal,
    pending,
    thread,
    stop,
    ask,
    resolve,
    list: () => send({ kind: 'list' }),
    read: (threadId: string) => send({ kind: 'read', threadId }),
    reset: () => {
      stop()
      chats.value = undefined
      messages.value = []
      thread.value = undefined
      proposal.value = undefined
      draft.value = ''
      error.value = ''
      status.value = ''
    },
  }
}
