import { contribute } from 'plankton'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import {
  composerAttachmentsFacet,
  type ComposerAttachmentSource,
} from '@src/lib/composer/registry/contract'
import type { ModelingDocument } from '@src/lib/kcl/modeling/document'
import { getSelectionTypeDisplayText } from '@src/lib/selections'
import { sourcePrompts } from '@src/lib/kcl/selectionPrompts'

export function modelingSelectionAttachment(
  documentFor: (group: EditorAreaGroup) => ModelingDocument | undefined
) {
  return contribute(
    composerAttachmentsFacet,
    (): ComposerAttachmentSource => ({
      id: 'kcl.selection',
      automatic(group) {
        const doc = group && documentFor(group)
        if (!doc || doc.signal.aborted) return
        const selections = doc.selectionRanges.value
        if (
          !selections.graphSelections.length &&
          !selections.otherSelections.length
        )
          return
        const editor = doc.editor
        const graph = editor.artifactGraph
        const label = getSelectionTypeDisplayText(editor.ast, selections, graph)
        if (!label) return
        return {
          label,
          revision: selections,
          async reference({ current_files, active_file }) {
            const stale = new Error(
              'The selected geometry changed. Review your selection and send again.'
            )
            if (
              doc.signal.aborted ||
              graph !== editor.artifactGraph ||
              !active_file ||
              !current_files[active_file]
            )
              return stale
            const src = editor.path.replaceAll('\\', '/')
            if (!src.endsWith('/' + active_file) && src !== active_file)
              return stale
            const root = src.slice(0, -active_file.length)
            const decoder = new TextDecoder()
            const code = decoder.decode(
              new Uint8Array(current_files[active_file])
            )
            if (code !== editor.code) return stale
            const files: Record<
              number,
              { relPath: string; fileContents: string }
            > = { 0: { relPath: active_file, fileContents: code } }
            for (const [index, module] of Object.entries(editor.fileNames)) {
              if (!Number(index) || module?.type !== 'Local') continue
              const path = module.value.replaceAll('\\', '/')
              const key = path.startsWith(root) ? path.slice(root.length) : path
              if (Object.hasOwn(current_files, key))
                files[Number(index)] = {
                  relPath: key,
                  fileContents: decoder.decode(
                    new Uint8Array(current_files[key])
                  ),
                }
            }
            const result = await sourcePrompts(
              selections,
              graph,
              files,
              await editor.prepareSelectionReferences()
            )
            return doc.signal.aborted || graph !== editor.artifactGraph
              ? stale
              : result
          },
        }
      },
    })
  )
}
