import { lineHighlightField } from '@src/editor/highlightextension'
import { toUtf8, sourceRangeToUtf16 } from '@src/lang/errors'
import { StateEffect, StateField } from '@codemirror/state'
import {
  Decoration,
  EditorView,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view'
import type { CodeEditorHost } from '@src/lib/editors/registry/contract'
import type {
  KclCorrespondenceEndpoints,
  CodeCorrespondenceHandle,
} from '@src/lib/kcl/correspondence/contract'
import { reportRejection } from '@src/lib/trap'
import type { SourceRange } from '@src/lang/wasm'

const setCorrespondence = StateEffect.define<readonly SourceRange[]>()
const correspondence = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update: (previous, transaction) => {
    for (const effect of transaction.effects) {
      if (!effect.is(setCorrespondence)) continue
      const ranges = new Map(
        effect.value
          .filter(
            (range) =>
              range[0] < range[1] &&
              range[0] >= 0 &&
              range[1] <= transaction.newDoc.length
          )
          .map((range) => [`${range[0]}:${range[1]}`, range])
      )
      return Decoration.set(
        [...ranges.values()].map((range) =>
          Decoration.mark({ class: 'cm-geometry-correspondence' }).range(
            range[0],
            range[1]
          )
        ),
        true
      )
    }
    // Correspondence describes executed bytes. Mapping it across arbitrary source edits would imply unproven provenance.
    return transaction.docChanged ? Decoration.none : previous
  },
  provide: (field) => EditorView.decorations.from(field),
})

/** Decorations never replace text selection, scroll a pane, or generate new picking intent. */
export function correspondenceCodeExtension(
  host: CodeEditorHost,
  bridge: KclCorrespondenceEndpoints
) {
  return [
    correspondence,
    lineHighlightField,
    EditorView.baseTheme({
      '.cm-geometry-correspondence': {
        backgroundColor: 'rgba(245, 185, 60, 0.22)',
        borderBottom: '1px solid rgba(245, 185, 60, 0.65)',
      },
    }),
    ViewPlugin.fromClass(
      class {
        handle: CodeCorrespondenceHandle | undefined
        destroyed = false
        mouseSelection:
          | { events: AbortController; changed: boolean }
          | undefined
        startMouseSelection(event: MouseEvent) {
          if (event.button !== 0) {
            return
          }
          this.cancelMouseSelection()
          const gesture = { events: new AbortController(), changed: false }
          this.mouseSelection = gesture
          const document = host.view.contentDOM.ownerDocument
          const { signal } = gesture.events
          document.addEventListener(
            'mouseup',
            (release) => {
              if (release.button !== 0) {
                return
              }
              gesture.events.abort()
              // zds-performance-exception: input-protocol -- Read the final selection after CodeMirror handles the same mouseup.
              setTimeout(() => {
                if (this.mouseSelection === gesture) {
                  this.mouseSelection = undefined
                  if (gesture.changed) {
                    this.handle?.commitSelection()
                  }
                }
              })
            },
            { capture: true, signal }
          )
          document.addEventListener(
            'mousemove',
            (move) => {
              if (!(move.buttons & 1)) {
                this.cancelMouseSelection()
              }
            },
            { signal }
          )
          document.defaultView?.addEventListener(
            'blur',
            () => this.cancelMouseSelection(),
            { signal }
          )
          document.addEventListener(
            'dragstart',
            () => this.cancelMouseSelection(),
            { signal }
          )
        }
        cancelMouseSelection() {
          this.mouseSelection?.events.abort()
          this.mouseSelection = undefined
        }
        constructor() {
          const handle = bridge.registerCode({
            id: Symbol('Code correspondence'),
            editor: host.editor,
            decorate: (ranges) => {
              if (
                !this.destroyed &&
                host.view.state.field(correspondence, false) !== undefined
              ) {
                if (
                  !ranges.length &&
                  !host.view.state.field(correspondence).size
                )
                  return
                const source = host.view.state.doc.toString()
                host.view.dispatch({
                  effects: setCorrespondence.of(
                    ranges.map((range) => sourceRangeToUtf16(range, source))
                  ),
                })
              }
            },
          })
          if (handle instanceof Error) reportRejection(handle)
          else this.handle = handle
        }
        update(update: ViewUpdate) {
          if (update.docChanged) {
            this.cancelMouseSelection()
            this.handle?.invalidate()
          }
          if (
            update.selectionSet &&
            update.transactions.some((transaction) =>
              transaction.isUserEvent('select')
            )
          ) {
            const pointer = update.transactions.some((transaction) =>
              transaction.isUserEvent('select.pointer')
            )
            if (!pointer) {
              this.cancelMouseSelection()
            }
            const gesture = this.mouseSelection
            if (gesture) {
              gesture.changed = true
            }
            const source = update.state.doc.toString()
            this.handle?.select(
              update.state.selection.ranges.map((range) =>
                toUtf8([range.from, range.to, 0], source)
              ),
              { preview: !!gesture }
            )
          }
        }
        destroy() {
          this.destroyed = true
          this.cancelMouseSelection()
          this.handle?.dispose()
        }
      },
      {
        eventObservers: {
          mousedown(event) {
            this.startMouseSelection(event)
          },
        },
      }
    ),
  ]
}
