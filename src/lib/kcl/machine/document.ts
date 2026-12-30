import { signal } from '@preact/signals-core'
import { buildMinimalDocumentChange } from '@src/lib/minimalDocumentChange'
import { sketchSceneGraphCompartment } from '@src/editor/plugins/sketch'
import type { Annotation } from '@codemirror/state'
import { requestWriteToFile } from '@src/editor/plugins/write'
import { committedInteractiveEdit } from '@src/lib/editors/historyReplay'
import { isolateHistory } from '@codemirror/commands'
import {
  EditorState,
  type StateEffect,
  Transaction,
  type TransactionSpec,
} from '@codemirror/state'
import { notifyModelingUpdate } from '@src/lib/kcl/modeling/transactions'
import type { Editor } from '@src/lib/editors/registry/contract'

import { sketchHistory } from '@src/lib/kcl/registry/checkpoints'
/**
 * Share document text and undo history while keeping the Modeling view’s local
 * selection and checkpoint listeners.
 *
 * recordRuntimeSource synchronously updates the native runtime's source snapshot.
 * When text changes locally, it runs before editor.dispatch publishes that text.
 * When undo/redo changes text, it runs before forwarding this owner's checkpoint
 * effects to its view. Checkpoint-only updates reuse the already recorded source.
 * This ordering lets the runtime recognize its own edits; otherwise automatic
 * execution can mistake them for edits from another view and close the editing session.
 *
 * onDocumentChangedElsewhere reports text changes outside this adapter: edits in
 * Code, another Modeling view, or history replay without this adapter's checkpoint
 * effects. The host uses it to invalidate native editing state that no longer
 * matches the shared document. This adapter's own edits and checkpoint replays
 * are handled separately.
 */
export function createModelingDocumentAdapter(
  editor: Editor,
  recordRuntimeSource: (text: string) => void,
  onDocumentChangedElsewhere: (text: string) => 'defer' | undefined
) {
  const history = sketchHistory.bind()
  const code = signal(editor.state.doc.toString())
  let baseline = code.peek()
  let checkpointId: number | null = null
  let local: EditorState | undefined
  let replay:
    | ((text: string, id: number | null, current: () => boolean) => void)
    | undefined
  function apply(
    transactions: readonly Transaction[],
    external = false,
    ids: readonly (number | null)[] = []
  ) {
    const last = transactions.at(-1)
    if (!last) return
    local = last.state
    const changed = transactions.some((tr) => tr.docChanged)
    if (changed) code.value = local.doc.toString()
    if (external) {
      if (changed) baseline = code.peek()
      checkpointId = ids.at(-1) ?? null
      const revision = local.doc
      replay?.(
        code.peek(),
        checkpointId,
        () => !closed && !deferred && local?.doc === revision
      )
    }
    notifyModelingUpdate(local, transactions)
  }
  let sending = false
  let deferred = false
  let closed = false
  const unsubscribe = editor.subscribe((update) => {
    if (closed || sending || !local) return
    const ids = update.transactions.flatMap(history.read)
    const hasEffects = ids.length > 0
    if (!update.docChanged && !hasEffects) return
    if (deferred || (!hasEffects && update.docChanged)) {
      // Tools still refer to the last parseable sketch. Keep its document
      // private until Code has a complete program again.
      const wasDeferred = deferred
      deferred =
        onDocumentChangedElsewhere(update.state.doc.toString()) === 'defer'
      if (deferred || closed) return
      if (wasDeferred) {
        apply(
          [
            local.update({
              changes: {
                from: 0,
                to: local.doc.length,
                insert: update.state.doc,
              },
              annotations: Transaction.addToHistory.of(false),
            }),
          ],
          true
        )
        return
      }
    } else if (hasEffects && update.docChanged) {
      // Undo/redo can repair text in a separate transaction. Record the
      // complete update before replaying its native checkpoints.
      recordRuntimeSource(update.state.doc.toString())
    }
    let state = local
    const transactions = update.transactions.map((transaction) => {
      const next = state.update({
        changes: transaction.changes,

        annotations: [
          Transaction.addToHistory.of(false),
          Transaction.userEvent.of(
            transaction.annotation(Transaction.userEvent) ?? 'sync'
          ),
        ],
      })
      state = next.state
      return next
    })
    apply(transactions, true, ids)
  })

  const suspend = () => {
    closed = true
    unsubscribe()
  }
  return {
    code,
    get checkpointId() {
      return checkpointId
    },
    set checkpointId(id: number | null) {
      checkpointId = id
    },
    bind: (onReplay: NonNullable<typeof replay>) => {
      replay = onReplay
      local = EditorState.create({
        doc: editor.state.doc,
        extensions: [
          EditorState.allowMultipleSelections.of(true),
          sketchSceneGraphCompartment.of([]),
        ],
      })
      function dispatch(
        spec: TransactionSpec,
        snapshot?: StateEffect<unknown>
      ) {
        if (!local || closed || deferred || editor.signal.aborted) return
        const transaction = local.update(spec)
        if (editor.readOnly.peek() && transaction.docChanged) return
        const publish = () => {
          const write = transaction.effects.find((effect) =>
            effect.is(requestWriteToFile)
          )
          if (!transaction.docChanged && !snapshot && !write?.value) return
          sending = true
          try {
            // Match Code surfaces: history records the editing view's cursor,
            // while ordinary selection moves remain local to that view.
            if (!editor.state.selection.eq(transaction.startState.selection))
              editor.dispatch({
                selection: transaction.startState.selection,
                annotations: Transaction.addToHistory.of(false),
              })
            // Record changed source before publication can trigger execution.
            // Effect-only commits publish their checkpoints without re-recording
            // the text already recorded during the interactive edit.
            if (transaction.docChanged)
              recordRuntimeSource(transaction.state.doc.toString())
            const isolation = transaction.annotation(isolateHistory)
            editor.dispatch({
              changes: transaction.changes,
              selection: transaction.state.selection,
              effects: [
                ...(write ? [write] : []),
                ...(snapshot ? [snapshot] : []),
                ...(snapshot && baseline !== code.peek()
                  ? [
                      committedInteractiveEdit.of({
                        before: baseline,
                        after: transaction.state.doc.toString(),
                      }),
                    ]
                  : []),
              ],
              annotations: [
                Transaction.addToHistory.of(
                  transaction.annotation(Transaction.addToHistory) ?? true
                ),
                Transaction.userEvent.of(
                  transaction.annotation(Transaction.userEvent) ?? 'input'
                ),
                ...(isolation ? [isolateHistory.of(isolation)] : []),
              ],
            })
          } finally {
            sending = false
          }
        }
        publish()
        apply([transaction])
        if (
          transaction.effects.some(
            (e) => e.is(requestWriteToFile) && e.value
          ) ||
          (transaction.docChanged &&
            transaction.annotation(Transaction.addToHistory) !== false)
        )
          baseline = code.peek()
      }
      return {
        get state() {
          return local ?? editor.state
        },
        dispatch: (spec: TransactionSpec) => dispatch(spec),
        edit(
          text: string,
          options: {
            shouldWriteToDisk?: boolean
            shouldAddToHistory?: boolean
          },
          extra: {
            effects?: StateEffect<unknown>[]
            annotations?: Annotation<unknown>[]
            sketchCheckpointId?: number | null
          }
        ) {
          if (
            closed ||
            deferred ||
            editor.signal.aborted ||
            editor.readOnly.peek()
          )
            return false
          const record = options.shouldAddToHistory ?? true
          const write = options.shouldWriteToDisk ?? true
          const next = extra.sketchCheckpointId ?? null
          dispatch(
            {
              changes:
                buildMinimalDocumentChange(code.peek(), text) ?? undefined,
              effects: [...(extra.effects ?? []), requestWriteToFile.of(write)],
              annotations: [
                ...(extra.annotations ?? []),
                Transaction.addToHistory.of(record),
                isolateHistory.of('full'),
              ],
            },
            record && (checkpointId != null || next != null)
              ? history.record(next, checkpointId)
              : undefined
          )
          if (code.peek() !== text) return false
          if (next != null || write) checkpointId = next
          return true
        },
      }
    },
    // A refresh may have retired this view while the document stayed open.
    // Only commit history on that same document, without publishing text.
    commitAppliedEdit: (path: string, before: string, after: string) => {
      if (
        editor.signal.aborted ||
        editor.src.peek() !== path ||
        editor.contents.peek() !== after
      )
        return
      editor.dispatch({
        effects: committedInteractiveEdit.of({ before, after }),
        annotations: isolateHistory.of('full'),
      })
    },
    undo: () => editor.undo(),
    redo: () => editor.redo(),
    get deferred() {
      return deferred
    },
    suspend,
    dispose: () => {
      suspend()
      replay = undefined
      local = undefined
    },
  }
}
export type ModelingDocumentAdapter = ReturnType<
  typeof createModelingDocumentAdapter
>
