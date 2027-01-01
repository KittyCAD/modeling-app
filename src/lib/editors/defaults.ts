import type { createEditorHistory } from '@src/lib/editors/history'
import { editorAppearance } from '@src/editor/plugins/theme/appearance'
import {
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
} from '@codemirror/autocomplete'
import { defaultKeymap, indentWithTab } from '@codemirror/commands'
import {
  bracketMatching,
  codeFolding,
  foldGutter,
  foldKeymap,
  indentOnInput,
} from '@codemirror/language'
import { lintGutter, lintKeymap } from '@codemirror/lint'
import {
  getSearchQuery,
  highlightSelectionMatches,
  searchKeymap,
  searchPanelOpen,
  type SearchQuery,
} from '@codemirror/search'
import { EditorState } from '@codemirror/state'
import { foldingRangesChanged } from '@src/lib/editors/folding'
import type { CodeEditorHost } from '@src/lib/editors/registry/contract'
import {
  EditorView,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
} from '@codemirror/view'

const invalidRegexp = (query: SearchQuery) =>
  query.regexp && !!query.search && !query.valid

// CodeMirror reopens an invalid search with the editor selection.
const keepInvalidQuery = ({ state }: EditorView) =>
  searchPanelOpen(state) && invalidRegexp(getSearchQuery(state))

const keepInvalidReplacement = (view: EditorView) =>
  view.root.activeElement?.matches('input[name=replace]') === true &&
  keepInvalidQuery(view)

/** Standard editing behavior shared by every file, independent of modeling and storage. */
export function defaultEditorExtensions(
  { editor, view }: CodeEditorHost,
  run: ReturnType<typeof createEditorHistory>['run']
) {
  const runHistory = (redo: boolean) =>
    run(editor, redo ? 'redo' : 'undo', view)
  return [
    editorAppearance(),
    EditorView.domEventHandlers({
      beforeinput: (event) => {
        if (
          event.inputType !== 'historyUndo' &&
          event.inputType !== 'historyRedo'
        )
          return false
        event.preventDefault()
        return event.inputType === 'historyUndo'
          ? runHistory(false)
          : runHistory(true)
      },
    }),
    drawSelection({ cursorBlinkRate: 1200 }),
    closeBrackets(),
    codeFolding(),
    keymap.of([
      ...closeBracketsKeymap,
      ...defaultKeymap,
      {
        key: 'Enter',
        scope: 'search-panel',
        run: keepInvalidReplacement,
        shift: keepInvalidReplacement,
      },
      ...['F3', 'Mod-g'].map((key) => ({
        key,
        scope: 'editor search-panel',
        run: keepInvalidQuery,
        shift: keepInvalidQuery,
      })),
      ...searchKeymap,
      { key: 'Mod-z', run: () => runHistory(false), preventDefault: true },
      { key: 'Mod-Shift-z', run: () => runHistory(true), preventDefault: true },
      { key: 'Mod-y', run: () => runHistory(true), preventDefault: true },
      ...foldKeymap,
      ...completionKeymap,
      ...lintKeymap,
      indentWithTab,
    ]),
    lintGutter(),
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightSpecialChars(),
    foldGutter({
      foldingChanged: ({ transactions }) =>
        transactions.some((tr) => tr.annotation(foldingRangesChanged)),
    }),
    EditorState.allowMultipleSelections.of(true),
    indentOnInput(),
    bracketMatching(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    EditorView.updateListener.of(({ view, state, startState }) => {
      if (!searchPanelOpen(state)) return
      const query = getSearchQuery(state)
      if (searchPanelOpen(startState) && query === getSearchQuery(startState))
        return
      const panel = view.dom.querySelector('.cm-search')
      const find = panel?.querySelector<HTMLInputElement>('input[name=search]')
      if (!panel || !find) return
      const invalid = invalidRegexp(query)
      const warning = panel.querySelector('[data-invalid-regexp]')
      if (invalid === !!warning) return
      find.setAttribute('aria-invalid', String(invalid))
      for (const button of panel.querySelectorAll<HTMLButtonElement>(
        '.cm-button'
      ))
        button.disabled = invalid
      if (invalid) {
        const message = view.dom.ownerDocument.createElement('div')
        message.setAttribute('role', 'status')
        message.dataset.invalidRegexp = ''
        message.textContent = 'Invalid regular expression'
        panel.prepend(message)
      } else {
        warning?.remove()
      }
    }),
    rectangularSelection(),
    dropCursor(),
  ]
}
