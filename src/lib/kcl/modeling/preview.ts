import * as Schema from 'effect/Schema'
import { computed, effect } from '@preact/signals-core'
import type { EditorAreaHost } from '@src/lib/editors/registry/contract'

// Workspace persists placement settings. Modeling owns their meaning and
// checks settings restored from user-edited layouts before using them.
const ModelingConfig = Schema.Struct({ preview: Schema.Boolean })
export type ModelingConfig = typeof ModelingConfig.Type
const isModelingConfig = Schema.is(ModelingConfig)

/** Preview belongs to this placement. A retained scene must lose its picks when editing resumes. */
export function modelingPreview(
  {
    config,
    workspaceId,
    onDispose,
  }: Pick<EditorAreaHost, 'config' | 'workspaceId' | 'onDispose'>,
  clearSelection: () => void
) {
  const preview = computed(() => {
    if (workspaceId?.value === 'home.preview') return true
    const settings = config?.value
    return isModelingConfig(settings) && settings.preview
  })
  onDispose(effect(() => (preview.value ? clearSelection : undefined)))
  return preview
}
