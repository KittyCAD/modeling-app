import { isErr } from '@src/lib/trap'
import {
  revealEditorArea,
  openAndRevealArea,
} from '@src/lib/workspaces/automation'
import { type Arrangement, revealDefaultArea } from '@src/lib/workspaces/layout'
import type {
  AreaContext,
  AreaContribution,
} from '@src/lib/workspaces/registry/contract'
import type { createWorkspaceTabs } from '@src/lib/workspaces/tabs'
import { useLayoutEffect } from 'react'
import toast from 'react-hot-toast'

/** Editors select the file first. Workspace owns placement and focus for
 * both editor requests and requests carried by navigation. */
export function useAreaReveal(
  arrangement: Arrangement | undefined,
  choices: readonly AreaContribution[],
  context: AreaContext,
  tabs?: ReturnType<typeof createWorkspaceTabs>
) {
  const navigation = arrangement && tabs?.areaRequest(arrangement)
  const editors = context.scope !== 'global' ? context.editors : undefined
  const editor = editors?.areaToReveal.value
  const file =
    editor?.areaId &&
    context.scope === 'project' &&
    context.active?.id === editor.id
      ? {
          areaId: editor.areaId,
          consume: () => editors?.consumeAreaReveal?.(editor),
        }
      : undefined
  const request =
    navigation && choices.some((item) => item.id === navigation.areaId)
      ? navigation
      : file
  const area = request && choices.find((item) => item.id === request.areaId)
  const fromEditor = request === file
  useLayoutEffect(() => {
    if (!arrangement || !area || !request?.consume()) return
    if (request === navigation && navigation.keepVisible) {
      const layout = revealDefaultArea(arrangement, area.id)
      if (layout !== arrangement.get()) arrangement.set(layout)
      const companion = choices.find(
        (item) => item.id === navigation.alsoReveal
      )
      if (companion && !arrangement.arranging.peek()) {
        const result = openAndRevealArea(arrangement, companion)
        if (isErr(result)) toast.error(result.message)
      }
      return
    }
    const result = fromEditor
      ? revealEditorArea(arrangement, area)
      : openAndRevealArea(arrangement, area)
    if (isErr(result)) toast.error(result.message)
  }, [arrangement, area, request, navigation, fromEditor, choices])
}
