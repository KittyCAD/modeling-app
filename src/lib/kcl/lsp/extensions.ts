import {
  LSPPlugin,
  showSignatureHelp,
  type LSPClient,
  type LSPClientExtension,
  type WorkspaceFile,
} from '@codemirror/lsp-client'
import { foldService, highlightingFor } from '@codemirror/language'
import { StateEffect, StateField, EditorState } from '@codemirror/state'
import {
  Decoration,
  EditorView,
  ViewPlugin,
  type DecorationSet,
} from '@codemirror/view'
import { tags, type Tag } from '@lezer/highlight'
import type {
  FoldingRange,
  SemanticTokens,
  VersionedTextDocumentIdentifier,
} from 'vscode-languageserver-protocol'
import { colorPicker } from '@src/lang/lsp/kcl/colors'
import { reportRejection } from '@src/lib/trap'
import { foldingRangesChanged } from '@src/lib/editors/folding'

const tokenTags: Record<string, Tag> = {
  keyword: tags.keyword,
  variable: tags.variableName,
  string: tags.string,
  number: tags.number,
  comment: tags.comment,
  operator: tags.operator,
  function: tags.function(tags.name),
  type: tags.typeName,
  property: tags.propertyName,
  parameter: tags.local(tags.name),
}

function highlights(state: EditorState, data: number[], legend: string[]) {
  let line = 1,
    offset = 0
  const marks = []
  for (let i = 0; i + 4 < data.length; i += 5) {
    line += data[i]
    offset = (data[i] ? 0 : offset) + data[i + 1]
    const tag = tokenTags[legend[data[i + 3]]]
    if (!tag || line > state.doc.lines) continue
    const row = state.doc.line(line)
    const from = row.from + offset,
      to = from + data[i + 2]
    const style = highlightingFor(state, [tag])
    if (style && from < to && to <= row.to)
      marks.push(Decoration.mark({ class: style }).range(from, to))
  }
  return Decoration.set(marks, true)
}

interface Fold {
  from: number
  to: number
}

function foldingOffsets(doc: string, ranges: FoldingRange[]): Fold[] {
  // KCL's folding response carries UTF-8 offsets in the line fields.
  const bytes = new TextEncoder().encode(doc)
  const decoder = new TextDecoder('utf-8', { ignoreBOM: true })
  const positions = new Map<number, number>()
  const offsets = new Set(
    ranges.flatMap((range) => [range.startLine, range.endLine])
  )
  let previous = 0
  let position = 0
  for (const offset of [...offsets].sort((a, b) => a - b)) {
    if (!Number.isInteger(offset) || offset < 0 || offset > bytes.length) {
      continue
    }
    position += decoder.decode(bytes.subarray(previous, offset), {
      stream: true,
    }).length
    positions.set(offset, position)
    previous = offset
  }
  return ranges.flatMap((range) => {
    const from = positions.get(range.startLine)
    const to = positions.get(range.endLine)
    return from !== undefined && to !== undefined && to > from
      ? [{ from, to }]
      : []
  })
}

interface Analysis {
  folds: Fold[]
  decorations: DecorationSet
}
const publish = StateEffect.define<Analysis>()
const empty = { folds: [], decorations: Decoration.none }
const analysis = StateField.define<Analysis>({
  create: () => empty,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(publish)) return effect.value
    return tr.docChanged
      ? { folds: [], decorations: value.decorations.map(tr.changes) }
      : value
  },
  provide: (field) =>
    EditorView.decorations.from(field, (value) => value.decorations),
})

interface AnalysisRequest {
  version: number
  result?: { folds: Fold[]; tokens: SemanticTokens | null }
}

/** Refresh the analyzed document and share its result across Code surfaces. */
export function kclExtensions(): LSPClientExtension[] {
  const views = new Set<EditorView>()
  const requests = new WeakMap<WorkspaceFile, AnalysisRequest>()
  function render(view: EditorView, client: LSPClient, file: WorkspaceFile) {
    const request = requests.get(file)
    const plugin = LSPPlugin.get(view)
    if (
      !request?.result ||
      file.version !== request.version ||
      plugin?.uri !== file.uri ||
      plugin.client !== client ||
      !plugin.unsyncedChanges.empty ||
      !view.state.doc.eq(file.doc)
    ) {
      return
    }
    const { folds, tokens } = request.result
    const provider = client.serverCapabilities?.semanticTokensProvider
    view.dispatch({
      annotations: foldingRangesChanged.of(true),
      effects: publish.of({
        folds,
        decorations:
          provider && tokens
            ? highlights(view.state, tokens.data, provider.legend.tokenTypes)
            : Decoration.none,
      }),
    })
  }
  function refresh(client: LSPClient, file: WorkspaceFile) {
    const request: AnalysisRequest = { version: file.version }
    requests.set(file, request)
    const params = { textDocument: { uri: file.uri } }
    void Promise.all([
      client.serverCapabilities?.foldingRangeProvider
        ? client.request<typeof params, FoldingRange[] | null>(
            'textDocument/foldingRange',
            params
          )
        : null,
      client.serverCapabilities?.semanticTokensProvider
        ? client.request<typeof params, SemanticTokens | null>(
            'textDocument/semanticTokens/full',
            params
          )
        : null,
    ])
      .then(([folds, tokens]) => {
        if (
          requests.get(file) !== request ||
          file.version !== request.version ||
          client.workspace.getFile(file.uri) !== file
        ) {
          return
        }
        request.result = {
          folds: folds ? foldingOffsets(file.doc.toString(), folds) : [],
          tokens,
        }
        for (const view of views) {
          render(view, client, file)
        }
      })
      .catch((error) => {
        if (requests.get(file) === request) {
          requests.delete(file)
          if (client.workspace.getFile(file.uri) === file) {
            reportRejection(error)
          }
        }
      })
  }
  return [
    {
      editorExtension: [
        EditorState.phrases.of({
          'New name': 'New name (start at the declaration)',
        }),
        colorPicker,
        analysis,
        // The KCL server supports signature help but advertises no trigger characters.
        EditorView.updateListener.of(({ view, state, transactions }) => {
          const plugin = LSPPlugin.get(view)
          if (
            !plugin ||
            plugin.client.serverCapabilities?.signatureHelpProvider?.triggerCharacters?.includes(
              ','
            )
          )
            return
          if (
            !transactions.some(
              (tr) => tr.docChanged && tr.isUserEvent('input.type')
            )
          )
            return
          const pos = state.selection.main.head
          if (pos && state.sliceDoc(pos - 1, pos) === ',')
            showSignatureHelp(view)
        }),
        ViewPlugin.define((view) => {
          views.add(view)
          queueMicrotask(() => {
            if (!views.has(view)) {
              return
            }
            const plugin = LSPPlugin.get(view)
            const file = plugin?.client.workspace.getFile(plugin.uri)
            if (plugin && file) {
              if (requests.get(file)?.version === file.version) {
                render(view, plugin.client, file)
              } else {
                refresh(plugin.client, file)
              }
            }
          })
          return {
            destroy: () => {
              views.delete(view)
            },
          }
        }),
        foldService.of((state, start, end) => {
          const fold = state
            .field(analysis)
            .folds.find((item) => item.from >= start && item.from <= end)
          return fold && fold.to > end ? { from: end, to: fold.to } : null
        }),
      ],
      notificationHandlers: {
        'kcl/documentAnalysisUpdated': (
          client,
          document: VersionedTextDocumentIdentifier
        ) => {
          client.sync()
          const file = client.workspace.getFile(document.uri)
          if (file?.getView() && file.version === document.version) {
            refresh(client, file)
          }
          return true
        },
      },
    },
  ]
}
