import { useLayoutEffect } from 'react'
import toast from 'react-hot-toast'
import { isErr } from '@src/lib/trap'
import {
  openAndRevealArea,
  type AvailableArea,
} from '@src/lib/workspaces/automation'
import { revealDefaultArea, type Arrangement } from '@src/lib/workspaces/layout'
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
  const fromEditor = request === file
  useLayoutEffect(() => {
    if (!arrangement || !area || !request?.consume()) return
    if ('keepVisible' in request && request.keepVisible) {
      const next = revealDefaultArea(arrangement, area.id)
      if (next !== arrangement.get()) arrangement.set(next)
      return
    }
    const result = fromEditor
      ? revealEditorArea(arrangement, area)
      : openAndRevealArea(arrangement, area)
    if (isErr(result)) toast.error(result.message)
  }, [arrangement, area, request, fromEditor])
}

/** Prefer one navigation column on Home, but allow any usable split. */
export function revealEditorArea(
  arrangement: Arrangement,
  area: AvailableArea
) {
  if (arrangement.definition.id === 'home.preview') {
    const below = { files: 'kcl.feature-tree', 'kcl.feature-tree': 'files' }[
      area.id
    ]
    if (below) {
      const stacked = openAndRevealArea(arrangement, area, { below })
      if (!isErr(stacked)) return stacked
    }
  }
  return openAndRevealArea(arrangement, area)
}
