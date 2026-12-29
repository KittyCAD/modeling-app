import { commitsDocument } from '@src/lib/save/committed'
import { computed, effect, untracked } from '@preact/signals-core'
import { EDITOR_SAVE_DEBOUNCE_MS } from '@src/lib/constants'
import type {
  Editor,
  EditorResourceHost,
} from '@src/lib/editors/registry/contract'
import type { EditorSave } from '@src/lib/save/registry/contract'
import { checkFollowUp } from '@src/lib/save/save'
import { reportRejection, trap } from '@src/lib/trap'

/** Debounce the backing document, so every mode and multiple views share one timer. */
export function attachAutosave(
  { editor, onDispose }: EditorResourceHost,
  saving: EditorSave,
  enabled: (editor: Editor) => boolean
) {
  let closed = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const cancel = () => {
    clearTimeout(timer)
    timer = undefined
  }
  // The settings actor publishes a snapshot on every transition. Watch the
  // resulting boolean so unrelated settings cannot postpone a pending save.
  const autosaveEnabled = computed(() => enabled(editor))
  const eligible = () =>
    !closed &&
    !editor.signal.aborted &&
    Boolean(editor.src.peek()) &&
    !editor.readOnly.peek() &&
    autosaveEnabled.peek()
  const state = saving.state(editor)
  let reverted: number | undefined
  const schedule = (current?: () => boolean) => {
    cancel()
    if (!eligible() || !state.peek().dirty) return
    timer = setTimeout(() => {
      timer = undefined
      if (!eligible() || !state.peek().dirty) return
      if (current) {
        const src = checkFollowUp(state)
        if (!current() || !src) return
        if (src.mutation) {
          void src.mutation
            .then(() => {
              if (current()) schedule(current)
            })
            .catch(reportRejection)
          return
        }
      }
      void saving
        .save(editor)
        .then((error) => {
          if (error && eligible()) trap(error)
        })
        .catch(reportRejection)
    }, EDITOR_SAVE_DEBOUNCE_MS)
  }
  onDispose(
    editor.subscribe((update) => {
      if (!commitsDocument(update)) return
      const { saving, dirty } = state.peek()
      reverted =
        saving && !dirty && eligible()
          ? untracked(() => checkFollowUp(state)?.revision)
          : undefined
      schedule()
    })
  )
  onDispose(
    effect(() => {
      void editor.src.value
      void editor.readOnly.value
      void autosaveEnabled.value
      reverted = undefined
      untracked(schedule)
    })
  )
  // An Undo matching the old baseline may only become dirty when the save finishes.
  onDispose(
    effect(() => {
      const { saving, dirty, error } = state.value
      if (saving || reverted === undefined) return
      const revision = reverted
      reverted = undefined
      if (
        timer ||
        error ||
        !dirty ||
        checkFollowUp(state)?.revision !== revision
      )
        return
      let current = true
      untracked(() => schedule(() => current))
      return () => {
        current = false
      }
    })
  )
  onDispose(() => {
    closed = true
    cancel()
  })
}
