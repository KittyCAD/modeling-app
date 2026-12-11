import type { ReadonlySignal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import type { DocumentSnapshot, DocumentViewContent } from '@zoo/zds-plugin'
import type { EditorViewProps } from '@src/lib/editors/registry/contract'
import { attachSafeLinkHandler, renderSafeMarkdown } from '@src/lib/markdown'
import { isErr } from '@src/lib/trap'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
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
  editTitle?: string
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
  const article = useRef<HTMLElement>(null)
  useEffect(() => {
    if (article.current) return attachSafeLinkHandler(article.current)
  }, [])
  const revision = context.revision.value
  const fresh = revision === run?.version
  const count = fresh ? (run?.content.pages.length ?? 0) : 0
  const blocks = fresh ? run?.content.pages[page]?.blocks : undefined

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
            case 'markdown':
              return (
                <div
                  key={index}
                  className="parsed-markdown"
                  dangerouslySetInnerHTML={{
                    __html: renderSafeMarkdown(
                      run.document.text.slice(block.from, block.to),
                      { allowImages: false }
                    ),
                  }}
                />
              )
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
        ref={article}
        tabIndex={-1}
        className="mx-auto w-full max-w-5xl flex-1 space-y-4 overflow-auto p-6"
      >
        {content}
      </article>
    </div>
  )
}
