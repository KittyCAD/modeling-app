import { isolateHistory } from '@codemirror/commands'
import { useSignals } from '@preact/signals-react/runtime'
import { useCallback, useRef, useState } from 'react'
import type { Executor } from '@src/lib/executors/registry/contract'
import { MarkdownDocument } from '@src/lib/markdown/MarkdownDocument'
import { EditableSlide } from '@src/lib/markdownSlides/EditableSlide'
import { markdownSlidesCapability } from '@src/lib/markdownSlides/executor'
import { useSlidePresentation } from '@src/lib/markdownSlides/presentation'
import { useSlideTheme } from '@src/lib/markdownSlides/theme'
import {
  SlideDeck,
  SlidePresentationDialog,
} from '@src/lib/markdownSlides/SlideDeck'
import { slideButtonClass } from '@src/lib/markdownSlides/presentationStyles'
import type {
  SlideAction,
  SlideShortcutFocus,
} from '@src/lib/markdownSlides/shortcuts'

export function MarkdownSlides({
  executor,
  shortcutFocus,
}: {
  executor: Executor
  shortcutFocus: SlideShortcutFocus
}) {
  useSignals()
  const { editor } = executor
  const result = executor.result(markdownSlidesCapability).value
  const theme = useSlideTheme()
  const count = result.data?.slides.length ?? 0
  const [index, setIndex] = useState(0)
  const presentation = useSlidePresentation()
  const inlineDeck = useRef<HTMLElement>(null)
  const presentationDeck = useRef<HTMLElement>(null)
  const current = Math.min(index, Math.max(0, count - 1))
  const canEdit =
    !editor.readOnly.value && result.input?.contents === editor.contents.value

  function editDeck(action: 'add' | 'remove') {
    if (
      editor.readOnly.peek() ||
      editor.signal.aborted ||
      result.input?.contents !== editor.contents.peek()
    )
      return
    const slides = result.data?.slides ?? []
    const slide = slides[current]
    const end = editor.state.doc.length
    if (action === 'add') {
      const from = slide?.to ?? 0
      const insert = slide
        ? `${from === end ? '\n\n' : ''}---\n\n## New slide\n${from === end ? '' : '\n'}`
        : '## New slide\n'
      editor.dispatch({
        changes: { from, to: slide ? from : end, insert },
        annotations: isolateHistory.of('full'),
      })
      setIndex(slide ? current + 1 : 0)
    } else if (slide) {
      const next = slides[current + 1]
      const previous = slides[current - 1]
      editor.dispatch({
        changes: {
          from: next ? slide.from : (previous?.to ?? 0),
          to: next?.from ?? end,
        },
        annotations: isolateHistory.of('full'),
      })
      setIndex(Math.min(current, Math.max(0, count - 2)))
    }
  }

  const navigate = useCallback(
    (action: SlideAction) => {
      const last = Math.max(
        0,
        (executor.result(markdownSlidesCapability).peek().data?.slides.length ??
          0) - 1
      )
      setIndex((index) => {
        const current = Math.min(index, last)
        switch (action) {
          case 'next':
            return Math.min(current + 1, last)
          case 'previous':
            return Math.max(current - 1, 0)
          case 'first':
            return 0
          case 'last':
            return last
        }
      })
    },
    [executor]
  )

  const slide = result.data?.slides[current]
  const loading = result.running && !result.data && !result.error
  const deckProps = {
    current,
    count,
    loading,
    navigate,
    shortcutFocus,
    theme,
    firstSlideHtml: result.data?.slides[0]?.html,
  }
  const content = (editing: boolean) => (
    <>
      {result.error && <p role="alert">{result.error.message}</p>}
      {slide ? (
        <article aria-label={`Slide ${current + 1}`}>
          {editing && !editor.readOnly.value ? (
            <EditableSlide
              key={current}
              editor={editor}
              slide={slide}
              source={result.input?.contents}
              deckRef={inlineDeck}
            />
          ) : (
            <MarkdownDocument html={slide.html} />
          )}
        </article>
      ) : loading ? (
        <p role="status">Rendering slides...</p>
      ) : (
        !result.error && <p>This Markdown file has no slides yet.</p>
      )}
    </>
  )

  return (
    <>
      <SlideDeck
        {...deckProps}
        deckRef={inlineDeck}
        content={content(true)}
        presentationAction={
          <div className="flex items-center gap-2">
            <button
              type="button"
              className={slideButtonClass}
              disabled={!canEdit}
              onClick={() => editDeck('add')}
            >
              Add slide
            </button>
            <button
              type="button"
              className={slideButtonClass}
              disabled={!canEdit || !count}
              onClick={() => editDeck('remove')}
            >
              Remove slide
            </button>
            <button
              type="button"
              className={slideButtonClass}
              aria-haspopup="dialog"
              disabled={!count}
              onClick={presentation.present}
            >
              Present
            </button>
          </div>
        }
      />
      <SlidePresentationDialog
        presentation={presentation}
        deckRef={presentationDeck}
      >
        <SlideDeck
          {...deckProps}
          deckRef={presentationDeck}
          content={content(false)}
          onExitPresentation={presentation.close}
        />
      </SlidePresentationDialog>
    </>
  )
}
