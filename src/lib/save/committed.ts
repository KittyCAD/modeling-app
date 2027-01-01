import { requestWriteToFile } from '@src/editor/plugins/write'
import type { EditorUpdate } from '@src/lib/editors/registry/contract'

/** A sketch preview changes visible text. The click that commits it can change only effects. */
export function commitsDocument(update: EditorUpdate) {
  return update.transactions.some(
    (transaction) =>
      transaction.effects.find((effect) => effect.is(requestWriteToFile))
        ?.value ?? transaction.docChanged
  )
}
