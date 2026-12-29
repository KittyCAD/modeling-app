import type { Signal } from '@preact/signals-core'
import {
  LSPClient,
  LSPPlugin,
  Workspace,
  serverCompletion,
  hoverTooltips,
  signatureHelp,
  formatDocument,
  type WorkspaceFile,
} from '@codemirror/lsp-client'
import { acceptCompletion } from '@codemirror/autocomplete'
import fsZds from '@src/lib/fs-zds'
import { formatterFor } from '@src/lib/editors/format'
import { ChangeSet, Prec, type Extension, type Text } from '@codemirror/state'
import { keymap, type EditorView } from '@codemirror/view'
import type { Diagnostic } from '@codemirror/lint'
import DOMPurify from 'dompurify'
import type {
  Position,
  PublishDiagnosticsParams,
} from 'vscode-languageserver-protocol'
import type { Editor } from '@src/lib/editors/registry/contract'
import type { LanguageConnection } from '@src/lib/lsp/registry/contract'

interface Document extends WorkspaceFile {
  editor: Editor
  views: Set<EditorView>
  changes: ChangeSet
  diagnostics: Signal<readonly Diagnostic[]>
}

function diagnosticOffset(doc: Text, { line, character }: Position) {
  if (!Number.isInteger(line) || line < 0 || line >= doc.lines) {
    return undefined
  }
  const row = doc.line(line + 1)
  if (!Number.isInteger(character) || character < 0 || character > row.length) {
    return undefined
  }
  return row.from + character
}

/** The Editor owns the protocol document, even while no Code surface is visible. */
class EditorWorkspace extends Workspace {
  diagnostic?: LanguageConnection['diagnostic']
  files: Document[] = []
  private versions = new Map<string, number>()
  private nextVersion(uri: string) {
    const version = (this.versions.get(uri) ?? 0) + 1
    this.versions.set(uri, version)
    return version
  }

  bind(
    editor: Editor,
    uri: string,
    languageId: string,
    diagnostics: Signal<readonly Diagnostic[]>
  ) {
    const views = new Set<EditorView>()
    const file: Document = {
      editor,
      diagnostics,
      uri,
      languageId,
      views,
      doc: editor.state.doc,
      version: this.nextVersion(uri),
      changes: ChangeSet.empty(editor.state.doc.length),
      getView: (preferred) =>
        preferred && views.has(preferred)
          ? preferred
          : (views.values().next().value ?? null),
    }
    this.files.push(file)
    this.client.didOpen(file)
    const stop = editor.subscribe((update) => {
      if (!update.docChanged) return
      diagnostics.value = []
      file.changes = file.changes.compose(update.changes)
      // Code surfaces finish applying the shared transaction before the plugin resets its changes.
      queueMicrotask(() => {
        if (this.files.includes(file)) this.client.sync()
      })
    })
    return () => {
      stop()
      diagnostics.value = []
      this.files = this.files.filter((candidate) => candidate !== file)
      this.client.didClose(uri)
    }
  }

  syncFiles() {
    const updates = this.files.flatMap((file) => {
      if (file.changes.empty) return []
      const update = { file, prevDoc: file.doc, changes: file.changes }
      file.doc = file.editor.state.doc
      file.changes = ChangeSet.empty(file.doc.length)
      file.version = this.nextVersion(file.uri)
      for (const view of file.views) LSPPlugin.get(view)?.clear()
      return [update]
    })

    // KCL uses full document sync. Recheck failed importers after sending the
    // edited modules, without clearing any errors until the server replies.
    const modules = new Set(
      updates.flatMap(({ file }) => {
        const path = file.editor.src.peek()
        return file.languageId === 'kcl' && path ? [path] : []
      })
    )
    if (!modules.size) return updates
    for (const file of this.files) {
      if (
        file.languageId !== 'kcl' ||
        !file.diagnostics.peek().some((item) => item.severity === 'error')
      )
        continue
      const path = file.editor.src.peek()
      if (!path) continue
      const imports = file.doc
        .toString()
        .matchAll(/\b(?:import|from)\s+["']([^"'\r\n]+)["']/g)
      if (
        !Array.from(imports).some(([, target]) =>
          modules.has(fsZds.resolve(fsZds.dirname(path), target))
        )
      )
        continue
      file.version = this.nextVersion(file.uri)
      updates.push({ file, prevDoc: file.doc, changes: file.changes })
    }
    return updates
  }

  openFile(uri: string, _languageId: string, view: EditorView) {
    const file = this.files.find((item) => item.uri === uri)
    if (!file) return
    file.views.add(view)
    queueMicrotask(() => {
      if (!file.views.has(view)) return
      formatterFor(view).value = this.client.serverCapabilities
        ?.documentFormattingProvider
        ? formatDocument
        : undefined
    })
  }
  closeFile(uri: string, view: EditorView) {
    this.files.find((file) => file.uri === uri)?.views.delete(view)
    queueMicrotask(() => {
      if (!LSPPlugin.get(view)) {
        formatterFor(view).value = undefined
      }
    })
  }
  publish(params: PublishDiagnosticsParams, requireVersion: boolean) {
    const file = this.files.find((item) => item.uri === params.uri)
    if (
      !file ||
      !file.changes.empty ||
      (params.version == null
        ? requireVersion
        : params.version !== file.version)
    )
      return
    file.diagnostics.value = this.convert(file, params)
  }
  private convert(file: Document, params: PublishDiagnosticsParams) {
    const diagnostics: Diagnostic[] = []
    for (const item of params.diagnostics) {
      const from = diagnosticOffset(file.doc, item.range.start)
      const to = diagnosticOffset(file.doc, item.range.end)
      if (from === undefined || to === undefined || from > to) {
        continue
      }
      const diagnostic: Diagnostic = {
        from,
        to,
        message: item.message,
        source: item.source,
        severity:
          item.severity === 2
            ? 'warning'
            : item.severity === 3
              ? 'info'
              : item.severity === 4
                ? 'hint'
                : 'error',
      }
      diagnostics.push(
        this.diagnostic?.(diagnostic, item.data, file.doc) ?? diagnostic
      )
    }
    return diagnostics
  }
}

export function startClient(
  connection: LanguageConnection,
  root: { uri: string; name: string }
) {
  let workspace: EditorWorkspace
  const client = new LSPClient({
    rootUri: root.uri,
    timeout: 30000,
    sanitizeHTML: (html) => DOMPurify.sanitize(html),
    workspace: (client) => {
      workspace = new EditorWorkspace(client)
      workspace.diagnostic = connection.diagnostic
      return workspace
    },
    extensions: [
      {
        editorExtension: Prec.highest(
          keymap.of([{ key: 'Tab', run: acceptCompletion }])
        ),
      },
      serverCompletion(),
      hoverTooltips(),
      signatureHelp(),
      {
        clientCapabilities: {
          textDocument: { publishDiagnostics: { versionSupport: true } },
        },
        notificationHandlers: {
          'textDocument/publishDiagnostics': (
            _client,
            params: PublishDiagnosticsParams
          ) => {
            workspace.publish(
              params,
              connection.requireDiagnosticVersion ?? false
            )
            return true
          },
        },
      },
      ...(connection.extensions ?? []),
    ],
  })
  let active = true
  const { transport } = connection
  client.connect({
    send: (message) => {
      if (active) transport.send(message)
    },
    subscribe: (handler) => transport.subscribe(handler),
    unsubscribe: (handler) => transport.unsubscribe(handler),
  })
  return {
    ready: client.initializing.then(() => {
      if (
        active &&
        client.serverCapabilities?.workspace?.workspaceFolders?.supported
      )
        client.notification('workspace/didChangeWorkspaceFolders', {
          event: { added: [root], removed: [] },
        })
    }),
    bind(
      editor: Editor,
      uri: string,
      languageId: string,
      publish: (extension: Extension) => void,
      diagnostics: Signal<readonly Diagnostic[]>
    ) {
      const stop = workspace.bind(editor, uri, languageId, diagnostics)
      publish(client.plugin(uri, languageId))
      return stop
    },
    dispose: () => {
      active = false
      // Disconnect replaces the upstream initialization promise. Let any pending
      // request settle against its original promise before removing the listener.
      const disconnect = () => client.disconnect()
      if (client.serverCapabilities) disconnect()
      else void client.initializing.then(disconnect, disconnect)
    },
  }
}
