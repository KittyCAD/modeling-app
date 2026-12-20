import { computed, effect } from '@preact/signals-core'
import type { EditorAreaHost } from '@src/lib/editors/registry/contract'

/** Preview belongs to this placement. A retained scene must lose its picks when editing resumes. */
export function modelingPreview(
  { config, onDispose }: Pick<EditorAreaHost, 'config' | 'onDispose'>,
  clearSelection: () => void
) {
  const preview = computed(() => config?.value?.preview === true)
  onDispose(effect(() => (preview.value ? clearSelection : undefined)))
  return preview
}
