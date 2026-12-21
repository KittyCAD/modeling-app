import type { EntityReference } from '@kittycad/lib'
import type { Selections } from '@src/machines/modelingSharedTypes'
import {
  getEventForQueryEntityTypeWithPoint,
  isEnginePrimitiveSelection,
} from '@src/lib/selections'
import { entityReferenceKey } from '@src/lib/kcl/scene/entityReference'

/** Resolve the same topology, patterns, planes and source ranges as a click, then publish one selection. */
export async function resolveBulkSelection(
  references: readonly EntityReference[],
  context: Parameters<typeof getEventForQueryEntityTypeWithPoint>[1],
  previous: Selections | undefined,
  current: () => boolean
) {
  const graphSelections = [...(previous?.graphSelections ?? [])]
  const otherSelections = [...(previous?.otherSelections ?? [])]
  const seen = new Set(
    graphSelections.map(
      (item) => item.entityRef && entityReferenceKey(item.entityRef)
    )
  )
  for (let i = 0; i < references.length; i += 12) {
    if (!current()) return
    const events = await Promise.all(
      references
        .slice(i, i + 12)
        .map((reference) =>
          getEventForQueryEntityTypeWithPoint({ reference }, context)
        )
    )
    for (const event of events) {
      if (event?.type !== 'Set selection') continue
      const data = event.data
      if (data.selectionType === 'singleCodeCursor') {
        const ref = data.selection.entityRef
        const key = ref && entityReferenceKey(ref)
        if (key && !seen.has(key)) {
          seen.add(key)
          graphSelections.push(data.selection)
        }
      } else if (
        data.selectionType !== 'completeSelection' &&
        data.selectionType !== 'mirrorCodeMirrorSelections'
      ) {
        const item = data.selection
        if (
          !otherSelections.some((existing) => {
            if (typeof existing === 'string' || typeof item === 'string')
              return existing === item
            if (
              isEnginePrimitiveSelection(existing) ||
              isEnginePrimitiveSelection(item)
            )
              return (
                isEnginePrimitiveSelection(existing) &&
                isEnginePrimitiveSelection(item) &&
                existing.entityId === item.entityId
              )
            return existing.id === item.id
          })
        )
          otherSelections.push(item)
      }
    }
  }
  if (current()) return { graphSelections, otherSelections }
}
