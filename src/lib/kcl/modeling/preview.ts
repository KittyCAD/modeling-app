import { useLayoutEffect } from 'react'
import { useAreaPresentation } from '@src/lib/workspaces/AreaPlacement'
import type { ModelingViewContext } from '@src/lib/kcl/registry/contract'

export function useModelingPreview(view: ModelingViewContext) {
  const presentation = useAreaPresentation()
  useLayoutEffect(() => {
    const preview = view.preview
    if (!preview || presentation !== 'preview') return
    preview.value = true
    return () => {
      view.selection.clear()
      preview.value = false
    }
  }, [view, presentation])
}
