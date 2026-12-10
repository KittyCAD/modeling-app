import { EditorSelection, EditorState, Transaction } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { defaultKeymap } from '@codemirror/commands'
import { markdown } from '@codemirror/lang-markdown'
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react'
import type { Editor } from '@src/lib/editors/registry/contract'
import { MarkdownDocument } from '@src/lib/markdown/MarkdownDocument'
import type {
  RenderedSlide,
  SlideBlock,
} from '@src/lib/markdownSlides/executor'

const inlineTheme = EditorView.theme({
  '&': {
    font: 'inherit',
    color: 'inherit',
    background: 'transparent',
  },
  '&.cm-focused': {
    outline: '1px solid',
    outlineOffset: '3px',
    outlineColor: 'color-mix(in srgb, currentColor 40%, transparent)',
    borderRadius: '2px',
  },
  '.cm-scroller': { font: 'inherit', lineHeight: 'inherit' },
  '.cm-content, .cm-line': { padding: '0' },
})

interface EditSession {
  slide: RenderedSlide
  source: string
  element: HTMLElement
  range: SlideBlock
  point?: { x: number; y: number }
}

export function EditableSlide({
  editor,
  slide,
  source,
  deckRef,
  canEdit,
}: {
  editor: Editor
  slide: RenderedSlide
  source: string | undefined
  deckRef: RefObject<HTMLElement | null>
  canEdit?: () => boolean
}) {
  const root = useRef<HTMLDivElement>(null)
  const [session, setSession] = useState<EditSession>()
  // Keep the rendered DOM mounted while CodeMirror owns one block's children.
  const displayed = session?.slide ?? slide
  const document = useMemo(
    () => <MarkdownDocument html={displayed.html} />,
    [displayed.html]
  )

  useLayoutEffect(() => {
    const element = root.current
    if (!element || session) return
    const blocks = element.querySelectorAll<HTMLElement>('[data-slide-block]')
    const open = (event: MouseEvent | KeyboardEvent) => {
      if (
        !(event.target instanceof Element) ||
        source !== editor.contents.peek()
      )
        return
      const block = event.target.closest<HTMLElement>('[data-slide-block]')
      if (!block || !element.contains(block)) return
      const range = slide.blocks[Number(block.dataset.slideBlock)]
      if (!range || editor.readOnly.peek() || canEdit?.() === false) return
      let point: EditSession['point']
      if (event instanceof MouseEvent) {
        if (
          event.target.closest('a, button, input, summary') ||
          event.metaKey ||
          event.ctrlKey ||
          event.altKey ||
          event.shiftKey ||
          element.ownerDocument.getSelection()?.isCollapsed === false
        )
          return
        if (event.detail > 0) point = { x: event.clientX, y: event.clientY }
      } else if (event.key !== 'Enter' || event.target !== block) {
        return
      }
      event.preventDefault()
      setSession({ slide, source, element: block, range, point })
    }
    for (const block of blocks) block.tabIndex = 0
    element.addEventListener('click', open)
    element.addEventListener('keydown', open)
    return () => {
      for (const block of blocks) block.removeAttribute('tabindex')
      element.removeEventListener('click', open)
      element.removeEventListener('keydown', open)
    }
  }, [canEdit, editor, session, slide, source])

  useLayoutEffect(() => {
    if (!session) return
    if (session.source !== editor.contents.peek() || canEdit?.() === false) {
      setSession(undefined)
      return
    }
    return mountInlineEditor(
      editor,
      session,
      () => setSession(undefined),
      deckRef,
      canEdit
    )
    // The session captured the rendered source. Executor updates during typing
    // must not replace the editor or reset its selection.
  }, [canEdit, editor, session, deckRef])

  return (
    <div
      className="[&_[data-slide-block][tabindex]]:cursor-text [&_a]:cursor-pointer"
      ref={root}
    >
      {document}
    </div>
  )
}

function mountInlineEditor(
  editor: Editor,
  { element, range: { from, to }, point }: EditSession,
  close: () => void,
  deckRef: RefObject<HTMLElement | null>,
  canEdit?: () => boolean
) {
  const original = [...element.childNodes]
  element.replaceChildren()
  let sending = false
  let syncing = false
  let valid = true

  const view = new EditorView({
    parent: element,
    state: EditorState.create({
      doc: editor.state.sliceDoc(from, to),
      extensions: [
        markdown(),
        EditorView.lineWrapping,
        inlineTheme,
        EditorView.contentAttributes.of({
          'aria-label': 'Edit slide Markdown',
        }),
        EditorState.changeFilter.of(
          () => valid && !editor.readOnly.peek() && canEdit?.() !== false
        ),
        keymap.of([
          {
            key: 'Escape',
            run: () => {
              close()
              deckRef.current?.focus({ preventScroll: true })
              return true
            },
          },
          ...defaultKeymap,
        ]),
        EditorView.domEventHandlers({ blur: close }),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged || syncing) return
          const changes: { from: number; to: number; insert: string }[] = []
          update.changes.iterChanges((start, end, _fromB, _toB, text) => {
            changes.push({
              from: from + start,
              to: from + end,
              insert: text.toString(),
            })
          })
          const previous = update.startState.selection.main
          const selection = update.state.selection.main
          sending = true
          try {
            editor.dispatch({
              selection: EditorSelection.single(
                from + previous.anchor,
                from + previous.head
              ),
              annotations: Transaction.addToHistory.of(false),
            })
            editor.dispatch({
              changes,
              selection: EditorSelection.single(
                from + selection.anchor,
                from + selection.head
              ),
              userEvent:
                update.transactions[0]?.annotation(Transaction.userEvent) ??
                'input',
            })
            to = from + update.state.doc.length
          } finally {
            sending = false
          }
        }),
      ],
    }),
  })
  view.dom.dataset.editorCode = ''
  view.dom.dataset.slideTextEditor = ''

  const unsubscribe = editor.subscribe((update) => {
    if (sending || !update.docChanged || !valid) return
    const changes: { from: number; to: number; insert: string }[] = []
    update.changes.iterChanges((start, end, _fromB, _toB, text) => {
      if (start < from || end > to) valid = false
      changes.push({
        from: start - from,
        to: end - from,
        insert: text.toString(),
      })
    })
    if (!valid) {
      if (view.hasFocus) deckRef.current?.focus({ preventScroll: true })
      close()
      return
    }
    to = update.changes.mapPos(to, 1)
    syncing = true
    try {
      view.dispatch({ changes, filter: false })
    } finally {
      syncing = false
    }
  })
  view.focus()
  const position = point && view.posAtCoords(point, false)
  view.dispatch({ selection: { anchor: position ?? view.state.doc.length } })
  return () => {
    unsubscribe()
    view.destroy()
    element.replaceChildren(...original)
  }
}
