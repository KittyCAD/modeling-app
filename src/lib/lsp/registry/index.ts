import { factory, contribute } from 'plankton'
import {
  codeEditorsExtensionFacet,
  editorCapabilityFacet,
} from '@src/lib/editors/registry/contract'
import { observations } from '@src/lib/lsp/registry/contract'
import { createSessions } from '@src/lib/lsp/sessions'

export default factory({
  key: 'lsp',
  dependencies: { languages: observations },
  create: ({ languages }) => {
    const sessions = createSessions(languages.servers)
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
