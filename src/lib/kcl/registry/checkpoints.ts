import { defineReversibleHistory } from '@src/lib/editors/reversibleHistory'

/** Undo and redo each select one native snapshot. A null snapshot rebuilds from source. */
export const sketchHistory = defineReversibleHistory<number | null>({
  id: 'kcl.sketch.checkpoints',
  matches: ({ languageId }) => languageId === 'kcl',
})
