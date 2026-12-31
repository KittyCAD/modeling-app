import type { Diagnostic } from '@codemirror/lint'
import type { Text } from '@codemirror/state'
import type { LSPClientExtension, Transport } from '@codemirror/lsp-client'
import type { EditorMatcher } from '@src/lib/editors/matching'
import type { FileReadOperations } from '@src/lib/fileSystem/workerBridge'
import { contract, Facet } from 'plankton'
import { inputs, observe } from '@src/registry/inputs'

export interface LanguageConnection {
  transport: Transport
  openDocument?: (uri: string) => boolean
  requireDiagnosticVersion?: boolean
  diagnostic?: (item: Diagnostic, data: unknown, doc: Text) => Diagnostic
  extensions?: readonly LSPClientExtension[]
}

/** A server runs once per matching project opening. Withdraw the connection
 * before restarting it and stop all work when the opening releases it. */
export interface LanguageServer {
  id: string
  matches: EditorMatcher
  connect: (
    files: FileReadOperations,
    publish: (connection: LanguageConnection | undefined) => void,
    opening?: AbortSignal
  ) => () => void
}

export const { languageServersFacet } = contract({
  languageServersFacet: new Facet<LanguageServer, readonly LanguageServer[]>(
    'lsp.servers',
    (servers) => servers
  ),
})
export const observations = inputs({ servers: observe(languageServersFacet) })
