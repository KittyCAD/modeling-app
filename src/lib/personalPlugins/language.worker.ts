import {
  type InitializeResult,
  BrowserMessageReader,
  BrowserMessageWriter,
  createProtocolConnection,
  InitializeRequest,
  DidOpenTextDocumentNotification,
  DidChangeTextDocumentNotification,
  DidCloseTextDocumentNotification,
  PublishDiagnosticsNotification,
  DefinitionRequest,
  CompletionRequest,
  HoverRequest,
  TextDocumentSyncKind,
  type TextDocumentItem,
} from 'vscode-languageserver-protocol/browser'
import type { LanguagePackage } from '@src/lib/personalPlugins/languagePackages'
import {
  createLanguageProject,
  viewProject,
} from '@src/lib/personalPlugins/language'

const connection = createProtocolConnection(
  new BrowserMessageReader(self),
  new BrowserMessageWriter(self)
)
const documents = new Map<string, TextDocumentItem>()
const project = createLanguageProject()
connection.onRequest(
  InitializeRequest.type,
  (): InitializeResult => ({
    capabilities: {
      textDocumentSync: TextDocumentSyncKind.Full,
      completionProvider: { triggerCharacters: ['.'] },
      hoverProvider: true,
      definitionProvider: true,
    },
  })
)

let packages: LanguagePackage[] = []
connection.onNotification(
  'zds/packages',
  ({ packages: next }: { packages: LanguagePackage[] }) => {
    packages = next
    changed()
  }
)
function packageFor(uri: string) {
  return packages.findLast((group) =>
    group.modules.some((module) => module.uri === uri)
  )
}
function prepare(uri: string) {
  const doc = documents.get(uri)
  if (!doc || doc.text.length > 500000) return
  const group = packageFor(uri)
  if (group) {
    const files = new Map<string, string>()
    let path
    for (const module of group.modules) {
      const name = '/' + module.name
      if (module.uri === uri) path = name
      files.set(name, documents.get(module.uri)?.text ?? module.text)
    }
    project.update(viewProject(group.controller, files))
    return path
  }
  if (!/\.zds\.[jt]s$/i.test(uri)) return
  const path = '/entry.zds.' + (uri.endsWith('.js') ? 'js' : 'ts')
  project.update(new Map([[path, doc.text]]))
  return path
}
connection.onRequest(DefinitionRequest.type, ({ textDocument, position }) => {
  const { uri } = textDocument
  const path = prepare(uri)
  if (!path) return null
  const target = project.definition(path, position)
  if (!target) return null
  const destination =
    target.file === path
      ? uri
      : packageFor(uri)?.modules.find(
          (module) => '/' + module.name === target.file
        )?.uri
  return destination ? { uri: destination, range: target.range } : null
})
let timer: ReturnType<typeof setTimeout>
function changed() {
  clearTimeout(timer)
  timer = setTimeout(() => {
    for (const { uri, version } of documents.values()) {
      const path = prepare(uri)
      void connection.sendNotification(PublishDiagnosticsNotification.type, {
        uri,
        version,
        diagnostics: path ? project.diagnostics(path) : [],
      })
    }
  }, 180)
}
connection.onNotification(
  DidOpenTextDocumentNotification.type,
  ({ textDocument }) => {
    documents.set(textDocument.uri, textDocument)
    changed()
  }
)
connection.onNotification(
  DidChangeTextDocumentNotification.type,
  ({ textDocument, contentChanges }) => {
    const doc = documents.get(textDocument.uri)
    const full = contentChanges.at(-1)
    if (!doc || !full || 'range' in full || textDocument.version <= doc.version)
      return
    documents.set(doc.uri, {
      ...doc,
      version: textDocument.version,
      text: full.text,
    })
    changed()
  }
)
connection.onNotification(
  DidCloseTextDocumentNotification.type,
  ({ textDocument }) => {
    documents.delete(textDocument.uri)
    changed()
  }
)
connection.onRequest(CompletionRequest.type, ({ textDocument, position }) => {
  const path = prepare(textDocument.uri)
  return path ? project.complete(path, position) : []
})
connection.onRequest(HoverRequest.type, ({ textDocument, position }) => {
  const path = prepare(textDocument.uri)
  return path ? project.hover(path, position) : null
})
connection.listen()
