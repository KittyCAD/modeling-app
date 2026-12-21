import { useLayoutEffect } from 'react'
import toast from 'react-hot-toast'
import { openLayout } from '@src/lib/workspaces/automation'
import { leaves, type Arrangement } from '@src/lib/workspaces/layout'
import type {
  AreaContext,
  AreaContribution,
} from '@src/lib/workspaces/registry/contract'
import type { createWorkspaceTabs } from '@src/lib/workspaces/tabs'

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
    context.scope === 'file' &&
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
  useLayoutEffect(() => {
    if (!arrangement || !area || !request?.consume()) return
    const root = arrangement.get()
    const opened = openLayout(root, area)
    if (opened instanceof Error) {
      toast.error(opened.message)
      return
    }
    if (opened !== root) arrangement.set(opened)
    const target = leaves(opened).find(
      (item) => item.areaId === area.id && !item.collapsed
    )
    if (target) arrangement.revealPlacement(target.id)
  }, [arrangement, area, request])
}
