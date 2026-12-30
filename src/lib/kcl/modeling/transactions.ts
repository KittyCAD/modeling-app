import {
  Facet,
  type EditorState,
  type Transaction,
  type TransactionSpec,
} from '@codemirror/state'
import { EditorView, type ViewUpdate } from '@codemirror/view'

/** A modeling interaction needs transactions and a local selection, even with no Code pane. */
export interface ModelingTransactions {
  readonly state: EditorState
  dispatch(spec: TransactionSpec): void
}

type Update = Pick<
  ViewUpdate,
  'state' | 'transactions' | 'docChanged' | 'selectionSet'
>
const listeners = Facet.define<(update: Update) => void>()

/** Standalone CodeMirror views notify through their own update cycle. */
export function onModelingUpdate(listener: (update: Update) => void) {
  return [listeners.of(listener), EditorView.updateListener.of(listener)]
}

export function notifyModelingUpdate(
  state: EditorState,
  transactions: readonly Transaction[]
) {
  const update = {
    state,
    transactions,
    docChanged: transactions.some((tr) => tr.docChanged),
    selectionSet: transactions.some((tr) => tr.selection !== undefined),
  }
  for (const listener of state.facet(listeners)) listener(update)
}
