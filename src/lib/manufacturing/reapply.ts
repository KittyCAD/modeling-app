import {
  type DraftPart,
  partFields,
  revisionInputs,
  sameRevisionParts,
  specKeys,
} from '@src/lib/manufacturing/draft'
import { parseSelection } from '@src/lib/manufacturing/part'
import { isErr } from '@src/lib/trap'
import isEqual from 'react-fast-compare'

function byPath(parts: readonly DraftPart[]) {
  return new Map(parts.map((part) => [part.entry, part]))
}

function samePart(a?: DraftPart, b?: DraftPart) {
  return a && b ? sameRevisionParts([a], [b]) : a === b
}

export function reapplyParts(
  original: readonly DraftPart[],
  latest: readonly DraftPart[],
  mine: readonly DraftPart[]
): DraftPart[] | undefined {
  const base = byPath(original)
  const draft = byPath(mine)
  const proposal = byPath(latest)

  // A replacement looks like a removal and an addition. If both removed
  // the same model, different additions could be competing replacements.
  if (
    original.some(({ entry }) => !draft.has(entry) && !proposal.has(entry)) &&
    (latest.some(({ entry }) => !base.has(entry) && !draft.has(entry)) ||
      mine.some(({ entry }) => !base.has(entry) && !proposal.has(entry)))
  )
    return

  for (const entry of new Set([...base.keys(), ...draft.keys()])) {
    const submitted = base.get(entry)
    const saved = proposal.get(entry)
    const edit = draft.get(entry)
    if (samePart(submitted, edit) || samePart(saved, edit)) continue
    if (samePart(submitted, saved)) {
      if (edit) proposal.set(entry, edit)
      else proposal.delete(entry)
      continue
    }

    // Both sides changed this part. Only merge specs for identical files.
    if (!submitted || !saved || !edit) return
    const theirs = revisionInputs(saved)
    const ours = revisionInputs(edit)
    if (
      theirs.version !== ours.version ||
      !isEqual(theirs.drawings, ours.drawings)
    )
      return

    const baseline = revisionInputs(submitted)
    const specs = { ...partFields(saved) }
    for (const key of specKeys) {
      if (ours[key] !== baseline[key]) specs[key] = String(ours[key])
    }
    proposal.set(entry, { ...saved, specs })
  }
  const parts = [...proposal.values()]
  return isErr(parseSelection(parts, 'revision')) ? undefined : parts
}
