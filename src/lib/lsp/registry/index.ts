import { diagnosticSources } from '@src/lib/editorProblems/registry/contract'
import { projectMount } from '@src/lib/projectSession/next/types'
import { languageCommands } from '@src/lib/lsp/registry/commands'
import { commandScopeService } from '@src/registry/contracts/commands'
import { factory, contribute } from 'plankton'
import {
  codeEditorsExtensionFacet,
  editorCapabilityFacet,
  editorsService,
} from '@src/lib/editors/registry/contract'
import { observations } from '@src/lib/lsp/registry/contract'
import { createSessions } from '@src/lib/lsp/sessions'
import { inputs, observeService } from '@src/registry/inputs'

const ownership = inputs({
  scopes: observeService(commandScopeService),
  editors: observeService(editorsService),
})

export default factory({
  key: 'lsp',
  dependencies: { languages: observations, ownership },
  create: ({ languages, ownership }) => {
    const commands = languageCommands(() => ownership.scopes.current.peek())
    const sessions = createSessions(languages.servers, (editor) => {
      const opening = ownership.editors.current.value?.openingFor(editor)
      if (!opening) return
      return {
        signal: opening.signal,
        caseSensitive: projectMount(opening.project.peek()).caseSensitive,
        root: () => opening.project.peek().contents,
        readBytes: (path) => opening.files.readBytes(path),
      }
    })
    return {
      items: [
        ...commands.items,
        contribute(diagnosticSources, () => ({
          kind: 'language' as const,
          read: ({ editor }) => sessions.diagnostics(editor).value,
        })),
        contribute(codeEditorsExtensionFacet, () => ({
          id: 'lsp.commands',
          matches: '*' as const,
          extensions: commands.focus,
        })),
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
