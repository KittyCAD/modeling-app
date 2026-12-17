import { LSPPlugin, type LSPClientExtension } from '@codemirror/lsp-client'
import { foldService, highlightingFor } from '@codemirror/language'
import { StateEffect, StateField, type EditorState } from '@codemirror/state'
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
} from 'vscode-languageserver-protocol'
import { colorPicker } from '@src/lang/lsp/kcl/colors'
import { reportRejection } from '@src/lib/trap'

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

interface Analysis {
  folds: FoldingRange[]
  decorations: DecorationSet
}
const publish = StateEffect.define<Analysis>()
const empty = { folds: [], decorations: Decoration.none }
const analysis = StateField.define<Analysis>({
  create: () => empty,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(publish)) return effect.value
    return tr.docChanged ? empty : value
  },
  provide: (field) =>
    EditorView.decorations.from(field, (value) => value.decorations),
})

/** The KCL server sends an AST notification without a URI. Refresh each visible
 * document once and share the result across its Code surfaces. */
export function kclExtensions(): LSPClientExtension[] {
  const views = new Set<EditorView>()
  let generation = 0
  return [
    {
      editorExtension: [
        colorPicker,
        analysis,
        ViewPlugin.define((view) => {
          views.add(view)
          return {
            destroy: () => {
              views.delete(view)
            },
          }
        }),
        foldService.of((state, start, end) => {
          const line = state.doc.lineAt(start)
          const fold = state
            .field(analysis)
            .folds.find((item) => item.startLine === line.number - 1)
          if (!fold || fold.endLine >= state.doc.lines) return null
          const to = state.doc.line(fold.endLine + 1).to
          return to > end ? { from: end, to } : null
        }),
      ],
      notificationHandlers: {
        'kcl/astUpdated': (client) => {
          const request = ++generation
          client.sync()
          const provider = client.serverCapabilities?.semanticTokensProvider
          for (const file of client.workspace.files) {
            if (!file.getView()) continue
            const version = file.version
            const params = { textDocument: { uri: file.uri } }
            void Promise.all([
              client.serverCapabilities?.foldingRangeProvider
                ? client.request<typeof params, FoldingRange[] | null>(
                    'textDocument/foldingRange',
                    params
                  )
                : null,
              provider
                ? client.request<typeof params, SemanticTokens | null>(
                    'textDocument/semanticTokens/full',
                    params
                  )
                : null,
            ])
              .then(([folds, tokens]) => {
                if (
                  request !== generation ||
                  version !== file.version ||
                  client.workspace.getFile(file.uri) !== file
                )
                  return
                for (const view of views) {
                  const plugin = LSPPlugin.get(view)
                  if (plugin?.uri !== file.uri || !plugin.unsyncedChanges.empty)
                    continue
                  view.dispatch({
                    effects: publish.of({
                      folds: folds ?? [],
                      decorations:
                        provider && tokens
                          ? highlights(
                              view.state,
                              tokens.data,
                              provider.legend.tokenTypes
                            )
                          : Decoration.none,
                    }),
                  })
                }
              })
              .catch(reportRejection)
          }
          return true
        },
      },
    },
  ]
}
