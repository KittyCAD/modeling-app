import { useLayoutEffect } from 'react'
import toast from 'react-hot-toast'
import { openAndRevealArea } from '@src/lib/workspaces/automation'
import { type Arrangement, leaves } from '@src/lib/workspaces/layout'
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
    const result = openAndRevealArea(arrangement, area)
    if (result instanceof Error) {
      toast.error(result.message)
      return
    }
    if (request === navigation) {
      if (area.scope === 'project' && area.hideOnReveal) {
        const hidden = leaves(arrangement.get()).find(
          (item) => item.areaId === area.hideOnReveal && !item.collapsed
        )
        arrangement.cover.value = hidden && {
          placementId: result,
          areaId: area.id,
          hidden,
        }
      } else if (area.id === arrangement.cover.peek()?.hidden.areaId) {
        arrangement.cover.value = undefined
      }
    }
  }, [arrangement, area, request, navigation])
}
