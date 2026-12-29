import * as Schema from 'effect/Schema'
import { computed, effect, type ReadonlySignal } from '@preact/signals-core'
import type { EditorAreaHost } from '@src/lib/editors/registry/contract'

// Workspace persists placement settings. Modeling owns their meaning and
// checks settings restored from user-edited layouts before using them.
const ModelingConfig = Schema.Struct({ preview: Schema.Boolean })
export type ModelingConfig = typeof ModelingConfig.Type
const isModelingConfig = Schema.is(ModelingConfig)

export const hasPreviewTools = Schema.is(
  Schema.Struct({
    preview: Schema.Literal(true),
    toolbar: Schema.Literal('collapsible'),
  })
)

export function modelingToolAccess(
  preview: ReadonlySignal<boolean>,
  config?: ReadonlySignal<unknown>
) {
  const previewTools = computed(() => hasPreviewTools(config?.value))
  // Home keeps the preview layout while its collapsible toolbar edits the project.
  // The editor still decides whether the underlying file is writable.
  const previewOnly = computed(() => preview.value && !previewTools.value)
  return { previewTools, previewOnly }
}

/** Preview belongs to this placement. A retained scene must lose its picks when editing resumes. */
export function modelingPreview(
  { config, onDispose }: Pick<EditorAreaHost, 'config' | 'onDispose'>,
  clearSelection: () => void
) {
  const preview = computed(() => {
    const settings = config?.value
    return isModelingConfig(settings) && settings.preview
  })
  onDispose(effect(() => (preview.value ? clearSelection : undefined)))
  return preview
}
