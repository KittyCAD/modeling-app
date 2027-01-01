import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useSignal, type Signal } from '@preact/signals-react'
import { useSignals } from '@preact/signals-react/runtime'
import { useAreaVisibility } from '@src/lib/workspaces/AreaPlacement'
import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import { renderSafeMarkdown } from '@src/lib/markdown'
import openWindow from '@src/lib/openWindow'
import { reportRejection } from '@src/lib/trap'
import {
  byPath,
  pages,
  searchDocs,
  topics,
  type Page,
} from '@src/lib/docs/catalog'
import styles from './Docs.module.css'

import {
  navigate,
  pageSize,
  type Navigation,
  type View,
} from '@src/lib/docs/navigation'

function Article({
  page,
  hash,
  open,
}: {
  page: Page
  hash?: string
  open: (view: View) => void
}) {
  const root = useRef<HTMLElement>(null)
  const markup = useMemo(
    () => ({ __html: renderSafeMarkdown(page.body, { breaks: false }) }),
    [page]
  )
  useLayoutEffect(() => {
    const article = root.current
    if (!article) return
    for (const image of article.querySelectorAll('img')) {
      image.loading = 'lazy'
      image.referrerPolicy = 'no-referrer'
    }
    const heading = Array.from(
      article.querySelectorAll('h1,h2,h3,h4,h5,h6')
    ).find(
      (el) =>
        '#' +
          el.textContent
            .trim()
            .toLowerCase()
            .replace(/[^\p{L}\p{N}\s-]/gu, '')
            .replace(/\s+/g, '-') ===
        hash
    )
    if (heading) heading.scrollIntoView({ block: 'start' })
    else article.scrollTop = 0
  }, [page, hash])
  return (
    <article
      className={styles.scroll}
      ref={root}
      aria-label={page.title}
      onClick={(event) => {
        if (!(event.target instanceof Element)) return
        const link =
          event.target.closest<HTMLAnchorElement>('a[data-safe-link]')
        if (!link) return
        const url = new URL(link.href)
        if (url.protocol !== 'https:' && url.protocol !== 'http:') {
          event.preventDefault()
          return
        }
        const target =
          url.origin === 'https://zoo.dev' &&
          (byPath.get(url.pathname + url.hash) ??
            byPath.get(url.pathname.replace(/\/$/, '')))
        if (
          target &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.shiftKey &&
          !event.altKey
        ) {
          event.preventDefault()
          open({
            kind: 'article',
            page: target,
            hash: target.path.includes('#') ? undefined : url.hash || undefined,
          })
        } else if (window.electron) {
          event.preventDefault()
          void openWindow(url.href).catch(reportRejection)
        }
      }}
    >
      <div className={styles.inner}>
        <p className="text-2 text-xs">{page.topic}</p>
        <h1 className="mt-1 mb-4 text-2xl font-semibold tracking-tight">
          {page.title}
        </h1>
        <div
          className={'parsed-markdown ' + styles.body}
          dangerouslySetInnerHTML={markup}
        />
      </div>
    </article>
  )
}

export type DocsReader = {
  element: HTMLElement
  search: (query: string) => void
  show: (url: string) => Error | undefined
}

export default function Docs({
  register,
  savedHistory,
}: {
  register?: (reader: DocsReader) => () => void
  savedHistory?: Signal<View[]>
}) {
  useSignals()
  const local = useSignal<View[]>([{ kind: 'home' }])
  const stack = savedHistory ?? local
  const history = stack.value
  const open = useCallback(
    (next: Navigation) => {
      stack.value = navigate(stack.peek(), next)
    },
    [stack]
  )
  const view = history[history.length - 1]
  const query = view.kind === 'search' ? view.query : ''
  const topic = view.kind === 'topic' ? view.topic : undefined
  const limit =
    view.kind === 'search' || view.kind === 'topic' ? view.limit : pageSize
  const input = useRef<HTMLInputElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const visible = useAreaVisibility()
  const positions = useRef(new WeakMap<View, number>())
  const scroller = () =>
    root.current?.querySelector<HTMLElement>(`.${styles.scroll}`)
  const remember = () => positions.current.set(view, scroller()?.scrollTop ?? 0)
  useLayoutEffect(() => {
    const pane = scroller()
    const top = positions.current.get(view)
    if (pane && top !== undefined) pane.scrollTop = top
  }, [view])
  // The parent portal attaches its container during layout effects.
  useEffect(() => {
    if (!visible || !root.current || !register) return
    return register({
      element: root.current,
      search(query) {
        open({ kind: 'search', query, limit: pageSize })
      },
      show(url) {
        const target = url.startsWith('https://zoo.dev/docs/')
          ? byPath.get(url.slice('https://zoo.dev'.length))
          : undefined
        if (url && !target)
          return new Error(
            'Use a Zoo documentation URL returned by docs.search.'
          )
        open(target ? { kind: 'article', page: target } : { kind: 'home' })
      },
    })
  }, [open, register, visible])
  const search = (query: string) => open({ kind: 'edit', query })
  const hits = useMemo(
    () =>
      query.trim()
        ? searchDocs(query)
        : topic
          ? pages
              .filter((item) => item.topic === topic)
              .sort((a, b) => a.title.localeCompare(b.title))
          : [],
    [query, topic]
  )
  const show = (path: string) => {
    const found = byPath.get(path)
    if (found) open({ kind: 'article', page: found })
  }
  const results = useRef<HTMLUListElement>(null)
  const returnPath = useRef<string | null>(null)
  useLayoutEffect(() => {
    const path = returnPath.current
    returnPath.current = null
    if (!path || (view.kind !== 'search' && view.kind !== 'topic')) return
    const index = hits.findIndex((hit) => hit.path === path)
    if (index >= 0 && index < view.limit) {
      results.current?.children[index]?.querySelector('button')?.focus()
    }
  }, [hits, view])
  return (
    <div
      ref={root}
      className={styles.area}
      data-reading-surface
      onClickCapture={remember}
      onScrollCapture={remember}
    >
      <div className={styles.toolbar}>
        {history.length > 1 && (
          <ActionButton
            Element="button"
            variant="secondary"
            size="sm"
            iconOnly
            aria-label="Back"
            title="Back"
            onClick={(event) => {
              // Keyboard and assistive clicks have no pointer click count.
              if (event.detail === 0 && view.kind === 'article') {
                returnPath.current = view.page.path
              }
              open({ kind: 'back' })
            }}
          >
            <CustomIcon name="arrowLeft" aria-hidden="true" />
          </ActionButton>
        )}
        <label className={styles.search}>
          <CustomIcon
            name="search"
            aria-hidden="true"
            className="size-4 shrink-0 text-2"
          />
          <input
            type="search"
            ref={input}
            placeholder="Search docs"
            aria-label="Search docs"
            value={query}
            maxLength={300}
            onChange={(event) => search(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key === 'Enter' &&
                !event.nativeEvent.isComposing &&
                hits[0]
              ) {
                event.preventDefault()
                show(hits[0].path)
              }
            }}
          />
        </label>
        {view.kind === 'article' && (
          <ActionButton
            Element="externalLink"
            to={'https://zoo.dev' + view.page.path + (view.hash ?? '')}
            variant="secondary"
            size="sm"
            iconOnly
            rel="noopener noreferrer"
            title="Open on zoo.dev"
            aria-label="Open on zoo.dev"
          >
            <CustomIcon name="link" aria-hidden="true" />
          </ActionButton>
        )}
      </div>
      {view.kind === 'article' ? (
        <Article page={view.page} hash={view.hash} open={open} />
      ) : (
        <div key={query || topic} className={styles.scroll}>
          <div className={styles.inner}>
            {query.trim() || topic ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="m-0 text-sm font-semibold tracking-tight">
                    {query.trim() ? 'Search results' : topic}
                  </h2>
                  <span role="status" className="text-2 text-xs tabular-nums">
                    {hits.length} {hits.length === 1 ? 'page' : 'pages'}
                  </span>
                </div>
                {hits.length ? (
                  <ul ref={results} className={styles.list}>
                    {hits.slice(0, limit).map((hit) => (
                      <li key={hit.path}>
                        <button
                          type="button"
                          className={`${styles.row} ${styles.result}`}
                          aria-label={hit.title}
                          title={hit.excerpt}
                          onClick={() => show(hit.path)}
                        >
                          <span className="font-medium">{hit.title}</span>
                          {!topic && (
                            <span className="text-2 text-xs">{hit.topic}</span>
                          )}
                          <span className="line-clamp-2 text-2 text-xs leading-relaxed">
                            {hit.excerpt}
                          </span>
                        </button>
                      </li>
                    ))}
                    {hits.length > limit && (
                      <li>
                        <ActionButton
                          Element="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => open({ kind: 'more' })}
                        >
                          Show more
                        </ActionButton>
                      </li>
                    )}
                  </ul>
                ) : (
                  <div className="grid justify-items-start gap-3 py-5">
                    <p className="text-2">
                      No results for “{query}”. Try a tool name or a shorter
                      phrase.
                    </p>
                    <ActionButton
                      Element="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        search('')
                        input.current?.focus()
                      }}
                    >
                      Clear search
                    </ActionButton>
                  </div>
                )}
              </>
            ) : (
              <>
                <h2 className="m-0 text-sm font-semibold tracking-tight">
                  Browse by topic
                </h2>
                <ul className={styles.grid}>
                  {topics.map((item) => (
                    <li key={item.name}>
                      <button
                        type="button"
                        className={styles.topic}
                        onClick={() =>
                          open({
                            kind: 'topic',
                            topic: item.name,
                            limit: pageSize,
                          })
                        }
                      >
                        <span className="font-medium tracking-tight">
                          {item.name}
                        </span>
                        <span className="text-xs text-2 leading-relaxed">
                          {item.description}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
                <h2 className="mt-6 mb-0 text-sm font-semibold tracking-tight">
                  Start here
                </h2>
                <ul className={styles.list}>
                  {[
                    '/docs/zoo-design-studio/getting-started',
                    '/docs/zoo-design-studio/zookeeper',
                    '/docs/kcl-lang/sketches',
                    '/docs/kcl-std',
                  ].map((path) => {
                    const item = byPath.get(path)
                    return (
                      item && (
                        <li key={path}>
                          <button
                            type="button"
                            className={styles.row}
                            onClick={() => show(path)}
                          >
                            <span className="font-medium">{item.title}</span>
                            <span className="text-2 text-xs">
                              {item.excerpt}
                            </span>
                          </button>
                        </li>
                      )
                    )
                  })}
                </ul>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
