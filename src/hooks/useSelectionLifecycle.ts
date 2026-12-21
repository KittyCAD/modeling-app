import { useEffect } from 'react'
import type { CommandArgument } from '@src/lib/commandTypes'
import { reportRejection } from '@src/lib/trap'
import {
  setSelectionFilter,
  type SelectionFilterTarget,
} from '@src/lib/selectionFilterUtils'
import type { Node } from '@rust/kcl-lib/bindings/Node'
import type { Program } from '@src/lang/wasm'

export interface SelectionFieldScene extends SelectionFilterTarget {
  readonly ast: Node<Program>
  showPlanes: () => Promise<unknown>
  hidePlanes: () => Promise<unknown>
}

/** Install the field filter synchronously so an old cleanup cannot overwrite a newer field. */
export function useSelectionLifecycle({
  arg,
  kclManager,
  showPlanes = true,
}: {
  arg?: CommandArgument<unknown>
  kclManager: SelectionFieldScene
  showPlanes?: boolean
}) {
  useEffect(() => {
    if (arg?.inputType !== 'selection') return
    if (arg.selectionFilter) setSelectionFilter(kclManager, arg.selectionFilter)
    return () => setSelectionFilter(kclManager)
  }, [arg, kclManager])
  useEffect(() => {
    if (
      arg?.inputType !== 'selection' ||
      !arg.selectionTypes.includes('plane') ||
      !showPlanes
    )
      return
    void kclManager.showPlanes().catch(reportRejection)
    return () => {
      const { start, end, body } = kclManager.ast
      if (start !== 0 || end !== 0 || body.length)
        void kclManager.hidePlanes().catch(reportRejection)
    }
  }, [arg, kclManager, showPlanes])
}
