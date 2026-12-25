import type {
  EditorsService,
  EditorAreaGroup,
} from '@src/lib/editors/registry/contract'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { computed, effect, signal } from '@preact/signals-core'
import { useEffect, useMemo } from 'react'

/** Standalone tabs own their selection. A project shares one selection across
 * its tabs and the tools that act on the visible document. */
export function createEditorSelection(
  editors: EditorsService | undefined,
  opening?: OpenProjectSession
) {
  const views =
    opening && editors
      ? computed(() => {
          // Duplicating an Area adds a presentation of the same document.
          // Only its first group participates in project document selection.
          const groups = editors.areaGroupsForProject(opening)
          return groups.filter(
            (group, index) =>
              groups.findIndex(
                (candidate) => candidate.editor === group.editor
              ) === index
          )
        })
      : (editors?.areaGroups ?? signal<readonly EditorAreaGroup[]>([]))
  const active = signal(views.peek().at(-1))

  function connect() {
    let previous = views.peek()
    const stopViews = effect(() => {
      const current = views.value
      const selected = active.peek()
      const added = current.findLast((view) => !previous.includes(view))
      if (added) active.value = added
      else if (!selected || !current.includes(selected)) {
        // Closing the selected tab keeps its neighbor in the same position.
        const index = selected ? previous.indexOf(selected) : -1
        active.value = current[index] ?? current.at(-1)
      }
      previous = current
    })

    // Only a new reveal request can override a manual tab selection.
    const stopReveal = effect(() => {
      const reveal = editors?.areaToReveal.value
      if (reveal) select(reveal.id)
    })
    return () => {
      stopReveal()
      stopViews()
    }
  }

  function select(id: symbol) {
    const view = views.peek().find((candidate) => candidate.id === id)
    if (view) active.value = view
  }
  return { views, active, select, connect }
}

export function useEditorSelection(
  editors: EditorsService | undefined,
  opening?: OpenProjectSession
) {
  const selection = useMemo(
    () => createEditorSelection(editors, opening),
    [editors, opening]
  )
  useEffect(() => selection.connect(), [selection])
  return selection
}
