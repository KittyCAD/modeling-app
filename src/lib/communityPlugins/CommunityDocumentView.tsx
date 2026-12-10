import type { ReadonlySignal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import type {
  CustomViewAction,
  CustomViewNode,
  CustomViewState,
  DocumentSnapshot,
  DocumentViewContent,
} from '@zoo/zds-plugin'
import type { EditorViewProps } from '@src/lib/editors/registry/contract'
import { renderSafeMarkdown } from '@src/lib/markdown'
import { MarkdownDocument } from '@src/lib/markdown/MarkdownDocument'
import { SandboxedDocumentView } from '@src/lib/communityPlugins/SandboxedDocumentView'
import {
  SlideDeck,
  SlidePresentationDialog,
} from '@src/lib/markdownSlides/SlideDeck'
import { slideButtonClass } from '@src/lib/markdownSlides/presentationStyles'
import { useSlidePresentation } from '@src/lib/markdownSlides/presentation'
import {
  renderEditablePresentationMarkdown,
  renderPresentationMarkdown,
} from '@src/lib/markdownSlides/presentationMarkdown'
import { EditableSlide } from '@src/lib/markdownSlides/EditableSlide'
import { useSlideTheme } from '@src/lib/markdownSlides/theme'
import type {
  SlideAction,
  SlideShortcutFocus,
} from '@src/lib/markdownSlides/shortcuts'
import { isErr } from '@src/lib/trap'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

interface ViewRun {
  content: DocumentViewContent
  document: DocumentSnapshot
  version: number
  result: unknown
  raw: string
}

interface DocumentViewContext {
  revision: ReadonlySignal<number>
  title: string
  runAutomatically: boolean
  slides: boolean
  slideShortcuts?: SlideShortcutFocus
  customView?: {
    documentTheme: boolean
    render: (state: CustomViewState) => CustomViewNode | Error
    onAction: (
      state: CustomViewState,
      action: string
    ) => CustomViewAction | Error
  }
  editTitle?: string
  canEditInline?: () => boolean
  run: (page: number, active: () => boolean) => Promise<ViewRun | Error>
  apply: (run: ViewRun, page: number) => Error | undefined
}

const button =
  'rounded border b-4 px-3 py-1.5 text-sm hover:bg-2 disabled:opacity-50'

export function CommunityDocumentView({
  context,
  editor,
  active,
}: EditorViewProps<DocumentViewContext>) {
  useSignals()
  const [run, setRun] = useState<ViewRun>()
  const [error, setError] = useState<string>()
  const [running, setRunning] = useState(false)
  const [page, setPage] = useState(0)
  const inlineDeck = useRef<HTMLElement>(null)
  const presentationDeck = useRef<HTMLElement>(null)
  const presentation = useSlidePresentation()
  const theme = useSlideTheme(
    context.slides || context.customView?.documentTheme === true
  )
  const currentPage = useRef(page)
  useLayoutEffect(() => {
    currentPage.current = page
  }, [page])
  const available = useRef(false)
  useLayoutEffect(() => {
    available.current = active
    return () => {
      available.current = false
    }
  }, [active])
  useLayoutEffect(() => {
    if (!active && presentation.presenting) presentation.close()
  }, [active, presentation])
  const revision = context.revision.value
  const fresh = revision === run?.version
  // Retain the mounted block while the executor catches up with each keystroke.
  const displayed = fresh || context.canEditInline ? run : undefined
  const count = displayed?.content.pages.length ?? 0
  const blocks = displayed?.content.pages[page]?.blocks
  const inlineEditing =
    context.canEditInline &&
    active &&
    !presentation.presenting &&
    !editor.readOnly.value
  const canEdit =
    !!context.editTitle && fresh && !running && active && !editor.readOnly.value
  const customState = useMemo<CustomViewState>(
    () => ({
      page,
      pageCount: count,
      presenting: presentation.presenting,
      running,
      canEdit,
    }),
    [page, count, presentation.presenting, running, canEdit]
  )
  const lastPage = useRef(0)
  useLayoutEffect(() => {
    lastPage.current = Math.max(0, count - 1)
  }, [count])
  const navigate = useCallback((action: SlideAction) => {
    setPage((page) => {
      switch (action) {
        case 'next':
          return Math.min(page + 1, lastPage.current)
        case 'previous':
          return Math.max(page - 1, 0)
        case 'first':
          return 0
        case 'last':
          return lastPage.current
      }
    })
  }, [])

  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      const current = () => available.current && !signal?.aborted
      setError(undefined)
      setRunning(true)
      try {
        const result = await context.run(currentPage.current, current)
        if (!current()) return
        if (isErr(result)) {
          setError(result.message)
          return
        }
        setRun(result)
        setPage((page) =>
          Math.min(page, Math.max(0, result.content.pages.length - 1))
        )
      } catch (cause) {
        if (current()) setError(String(cause))
      } finally {
        if (!signal?.aborted) setRunning(false)
      }
    },
    [context]
  )

  useEffect(() => {
    if (!active || !context.runAutomatically) return
    const controller = new AbortController()
    void refresh(controller.signal)
    return () => controller.abort()
  }, [active, context.runAutomatically, refresh, revision])

  const runAction = !context.runAutomatically && (
    <button
      type="button"
      className={button}
      disabled={running || !active}
      onClick={() => void refresh()}
    >
      Run on this document
    </button>
  )
  const editAction = context.editTitle && run && (
    <button
      type="button"
      className={button}
      disabled={!fresh || running || !active || editor.readOnly.value}
      onClick={() => setError(context.apply(run, page)?.message)}
    >
      {context.editTitle}
    </button>
  )

  const content = (
    <>
      {error && <p role="alert">{error}</p>}
      {run && !fresh && !context.runAutomatically && (
        <p role="status">
          The document changed. Run again to refresh this view.
        </p>
      )}
      {run &&
        blocks?.map((block, index) => {
          switch (block.kind) {
            case 'markdown': {
              const markdown = run.document.text.slice(block.from, block.to)
              if (inlineEditing) {
                return (
                  <EditableSlide
                    key={`${page}:${index}`}
                    editor={editor}
                    slide={renderEditablePresentationMarkdown(
                      markdown,
                      block.from
                    )}
                    source={run.raw}
                    deckRef={inlineDeck}
                    canEdit={context.canEditInline}
                  />
                )
              }
              return (
                <MarkdownDocument
                  key={index}
                  html={
                    context.slides || context.customView
                      ? renderPresentationMarkdown(markdown)
                      : renderSafeMarkdown(markdown, {
                          projectDocument: true,
                          allowImages: 'project',
                        })
                  }
                />
              )
            }
            case 'heading':
              return (
                <h2 key={index} className="text-xl font-semibold">
                  {block.text}
                </h2>
              )
            case 'text':
              return (
                <p key={index} className="whitespace-pre-wrap break-words">
                  {block.text}
                </p>
              )
            case 'code':
              return (
                <pre key={index} className="overflow-auto rounded bg-2 p-3">
                  <code>{block.text}</code>
                </pre>
              )
          }
        })}
    </>
  )

  const firstSlideHtml =
    theme && run
      ? run.content.pages[0]?.blocks
          .map((block) =>
            block.kind === 'markdown'
              ? renderSafeMarkdown(
                  run.document.text.slice(block.from, block.to),
                  {
                    projectDocument: true,
                    allowImages: false,
                  }
                )
              : ''
          )
          .join('')
      : undefined
  if (context.customView) {
    const component = context.customView
    const props = {
      active,
      title: context.title,
      state: customState,
      render: component.render,
      shortcutFocus: context.slideShortcuts,
      theme,
      markers: firstSlideHtml,
      dispatch(action: string, activated: boolean) {
        if (!available.current) return
        const outcome = component.onAction(customState, action)
        if (isErr(outcome)) {
          setError(outcome.message)
          return
        }
        if (!outcome) return
        switch (outcome.type) {
          case 'page':
            setPage(outcome.page)
            break
          case 'present':
            if (activated && count && !presentation.presenting)
              presentation.present()
            break
          case 'exit':
            presentation.close()
            break
          case 'edit':
            if (activated && run && canEdit)
              setError(context.apply(run, page)?.message)
            break
          case 'run':
            if (activated && !running) void refresh()
            break
        }
      },
    }
    return (
      <>
        <SandboxedDocumentView
          {...props}
          active={active && !presentation.presenting}
          deckRef={inlineDeck}
          page={presentation.presenting ? null : content}
        />
        {active && (
          <SlidePresentationDialog
            presentation={presentation}
            deckRef={presentationDeck}
          >
            <SandboxedDocumentView
              {...props}
              deckRef={presentationDeck}
              page={content}
            />
          </SlidePresentationDialog>
        )}
      </>
    )
  }

  if (context.slides) {
    const deck = {
      count,
      current: page,
      loading: running,
      content,
      firstSlideHtml,
      navigate,
      theme,
      shortcutFocus: context.slideShortcuts,
    }
    return (
      <>
        <SlideDeck
          {...deck}
          deckRef={inlineDeck}
          content={presentation.presenting ? null : content}
          leadingAction={runAction}
          presentationAction={
            <div className="flex items-center gap-2">
              {editAction}
              <button
                type="button"
                className={slideButtonClass}
                aria-haspopup="dialog"
                disabled={!count || !active}
                onClick={presentation.present}
              >
                Present
              </button>
            </div>
          }
        />
        {active && (
          <SlidePresentationDialog
            presentation={presentation}
            deckRef={presentationDeck}
          >
            <SlideDeck
              {...deck}
              deckRef={presentationDeck}
              onExitPresentation={presentation.close}
            />
          </SlidePresentationDialog>
        )}
      </>
    )
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b b-4 px-4 py-2">
        {runAction}
        {count > 1 && (
          <>
            <button
              type="button"
              className={button}
              disabled={page === 0}
              onClick={() => setPage(page - 1)}
            >
              Previous
            </button>
            <span role="status" className="text-sm tabular-nums">
              Page {page + 1} of {count}
            </span>
            <button
              type="button"
              className={button}
              disabled={page + 1 >= count}
              onClick={() => setPage(page + 1)}
            >
              Next
            </button>
          </>
        )}
        {editAction}
      </div>
      <article
        ref={inlineDeck}
        tabIndex={-1}
        className="mx-auto w-full max-w-5xl flex-1 space-y-4 overflow-auto p-6"
      >
        {content}
      </article>
    </div>
  )
}
