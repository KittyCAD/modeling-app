import { computed, effect, signal } from '@preact/signals-core'
import { defineEditorView } from '@src/lib/editors/views'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type { Analyze } from '@src/lib/kcl/dfm/analysis'
import { createInspection } from '@src/lib/kcl/dfm/inspection'
import { DfmView } from '@src/lib/kcl/dfm/DfmView'

export function rhinoView(
  analyze: Analyze,
  files: () => FileOperationsRegistryService | undefined
) {
  return defineEditorView(({ editor, onDispose }) => {
    const changed = signal(0)
    onDispose(
      effect(() => {
        const src = editor.src.value
        const desktop = window.electron
        if (!desktop || !src || !desktop.path.isAbsolute(src)) return
        const id = crypto.randomUUID()
        desktop.watchFileOn(src, id, () => {
          changed.value++
        })
        return () => desktop.watchFileOff(src, id)
      })
    )
    const input = computed(() => ({
      src: editor.src.value,
      files: files(),
      revision: changed.value,
    }))
    const inspector = createInspection(
      analyze,
      async () => {
        const { src, files } = input.peek()
        return src && files
          ? files.readFile(src)
          : new Error('Rhino file unavailable')
      },
      () => input.value
    )
    onDispose(inspector.dispose)
    void inspector.reload()
    return { inspector, action: 'Reload' }
  })({
    id: 'rhino.dfm',
    label: 'DfM',
    requireMatch: true,
    priority: 1000,
    matches: '.3dm',
    Component: DfmView,
  })
}
