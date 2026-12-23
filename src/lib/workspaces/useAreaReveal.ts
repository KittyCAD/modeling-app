import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { isErr } from '@src/lib/trap'
import {
  type AvailableArea,
  openAndRevealArea,
} from '@src/lib/workspaces/automation'
import {
  type Arrangement,
  leaves,
  revealDefaultArea,
} from '@src/lib/workspaces/layout'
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

// A preset's preferred neighbor may have become too small after resizing.
export function revealEditorArea(
  arrangement: Arrangement,
  choice: AvailableArea,
  opening?: OpenProjectSession,
  pinned?: EditorAreaGroup
) {
  // A locked pane stays on its own file when a problem in another file is revealed.
  const area =
    opening && choice.scope === 'file'
      ? {
          ...choice,
          canReuse: (id: string) =>
            arrangement.fileLocks.get(opening, id, choice.id)?.view === pinned,
        }
      : choice
  const below = arrangement.definition.areas?.[area.id]?.preferBelow
  const stacked = below && openAndRevealArea(arrangement, area, { below })
  const target =
    stacked && !isErr(stacked) ? stacked : openAndRevealArea(arrangement, area)
  // A fixer opened from a locked Area must follow that file, even if the active tab differs.
  if (opening && pinned && choice.scope === 'file' && !isErr(target)) {
    const item = leaves(arrangement.get()).find((item) => item.id === target)
    if (item) arrangement.fileLocks.lock(item, opening, pinned)
  }
  return target
}
