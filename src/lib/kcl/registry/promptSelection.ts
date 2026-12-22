import { contribute } from 'plankton'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import { composerAttachmentsFacet } from '@src/lib/composer/registry/contract'
import type {
  ComposerAttachmentSource,
  PromptAttachments,
} from '@src/lib/composer/registry/contract'
import type {
  ModelingDocument,
  ModelingEditor,
} from '@src/lib/kcl/modeling/document'
import { getSelectionTypeDisplayText } from '@src/lib/selections'
import type { Selections } from '@src/machines/modelingSharedTypes'

/** Keep structured geometry references out of the user's editable text. */
export class KclPromptSelection {
  constructor(readonly selections: Selections) {}
}

export function promptSelection(attachments?: PromptAttachments) {
  return (
    attachments?.references.find(
      (r): r is KclPromptSelection => r instanceof KclPromptSelection
    )?.selections ?? null
  )
}

export function selectionPin(
  model: Pick<ModelingEditor, 'ast' | 'artifactGraph'>,
  selections: Selections
) {
  if (!selections.graphSelections.length && !selections.otherSelections.length)
    return
  const label = getSelectionTypeDisplayText(
    model.ast,
    selections,
    model.artifactGraph
  )
  if (label)
    return {
      label,
      revision: selections,
      reference: new KclPromptSelection(selections),
    }
}

export const kclSelectionSource = (
  automatic: NonNullable<ComposerAttachmentSource['automatic']>
): ComposerAttachmentSource => ({ id: 'kcl.selection', automatic })

export function modelingSelectionAttachment(
  documentFor: (group: EditorAreaGroup) => ModelingDocument | undefined
) {
  return contribute(composerAttachmentsFacet, () =>
    kclSelectionSource((group) => {
      const doc = group && documentFor(group)
      if (doc && !doc.signal.aborted)
        return selectionPin(doc.editor, doc.selectionRanges.value)
    })
  )
}
