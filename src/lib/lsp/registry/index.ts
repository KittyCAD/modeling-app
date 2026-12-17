import { factory, contribute } from 'plankton'
import {
  codeEditorsExtensionFacet,
  editorCapabilityFacet,
  editorsService,
} from '@src/lib/editors/registry/contract'
import { observations } from '@src/lib/lsp/registry/contract'
import { createSessions } from '@src/lib/lsp/sessions'
import { inputs, observeService } from '@src/registry/inputs'

const ownership = inputs({ editors: observeService(editorsService) })

export default factory({
  key: 'lsp',
  dependencies: { languages: observations, ownership },
  create: ({ languages, ownership }) => {
    const sessions = createSessions(languages.servers, (editor) => {
      const opening = ownership.editors.current.value?.openingFor(editor)
      if (!opening) return
      return {
        signal: opening.signal,
        caseSensitive: opening.project.peek().storage?.type === 'cloud',
        root: () => opening.project.peek().contents,
        readBytes: (path) => opening.files.readBytes(path),
      }
    })
    return {
      items: [
        contribute(editorCapabilityFacet, () => ({
          id: 'lsp.documents',
          matches: '*' as const,
          setup: sessions.setup,
        })),
        contribute(codeEditorsExtensionFacet, () => ({
          id: 'lsp.features',
          matches: '*' as const,
          extensions: ({ editor }) => sessions.binding(editor),
        })),
      ],
      dispose: sessions.dispose,
    }
  },
})
