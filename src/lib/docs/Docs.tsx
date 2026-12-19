import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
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

type View = {
  query: string
  topic?: string
  page?: Page
  hash?: string
  limit?: number
}

const home: View = { query: '' }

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
    () => ({ __html: renderSafeMarkdown(page.body) }),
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
            page: target,
            hash: target.path.includes('#') ? '' : url.hash,
            query: '',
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
}: {
  register?: (reader: DocsReader) => () => void
}) {
  const [history, setHistory] = useState<View[]>([home])
  const view = history[history.length - 1]
  const { page, query, topic, limit = 40 } = view
  const open = (next: View) => setHistory((previous) => [...previous, next])
  const input = useRef<HTMLInputElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const visible = useAreaVisibility()
  // The parent portal attaches its container during layout effects.
  useEffect(() => {
    if (!visible || !root.current || !register) return
    return register({
      element: root.current,
      search(query) {
        setHistory((previous) =>
          previous[previous.length - 1].query === query
            ? previous
            : [...previous, { query }]
        )
      },
      show(url) {
        const target = url.startsWith('https://zoo.dev/docs/')
          ? byPath.get(url.slice('https://zoo.dev'.length))
          : undefined
        if (url && !target)
          return new Error(
            'Use a Zoo documentation URL returned by docs.search.'
          )
        setHistory((previous) => {
          const current = previous[previous.length - 1]
          if (
            target ? current.page === target && !current.hash : current === home
          )
            return previous
          return [...previous, target ? { page: target, query: '' } : home]
        })
      },
    })
  }, [register, visible])
  const search = (value: string) => {
    if (!value.trim() && !page && !query) return
    if (!value && query) {
      setHistory((previous) => previous.slice(0, -1))
      return
    }
    const next = { query: value }
    setHistory((previous) =>
      query ? [...previous.slice(0, -1), next] : [...previous, next]
    )
  }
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
    if (found) open({ page: found, query: '' })
  }
  return (
    <div ref={root} className={styles.area} data-reading-surface>
      <div className={styles.toolbar}>
        {history.length > 1 && (
          <ActionButton
            Element="button"
            variant="secondary"
            size="sm"
            iconOnly
            aria-label="Back"
            title="Back"
            onClick={() => setHistory((previous) => previous.slice(0, -1))}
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
        {page && (
          <ActionButton
            Element="externalLink"
            to={'https://zoo.dev' + page.path + (view.hash ?? '')}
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
      {page ? (
        <Article page={page} hash={view.hash} open={open} />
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
                  <ul className={styles.list}>
                    {hits.slice(0, limit).map((hit) => (
                      <li key={hit.path}>
                        <button
                          type="button"
                          className={styles.row}
                          aria-label={hit.title}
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
                          onClick={() =>
                            setHistory((previous) => [
                              ...previous.slice(0, -1),
                              { ...view, limit: limit + 40 },
                            ])
                          }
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
                        onClick={() => open({ query: '', topic: item.name })}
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
