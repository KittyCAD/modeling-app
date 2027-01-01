import { signal, type Signal } from '@preact/signals-core'
import type { GlobalAreaProps } from '@src/lib/workspaces/registry/contract'
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { onEnvironmentDomainChange } from '@src/env'
import { withAPIBaseURL } from '@src/lib/withBaseURL'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import { CustomIcon } from '@src/components/CustomIcon'
import { External } from '@src/lib/apiAccount/External'
import { ApiEndpoints, ApiMap } from '@src/lib/apiAccount/ApiMap'
import {
  apiWorkflows,
  platformTopics,
  developerDocs,
  bundledEndpoints,
  schemaEndpoints,
  type APIWorkflow,
} from '@src/lib/apiAccount/apiCatalog'
import styles from './ApiReference.module.css'

function useEndpoints() {
  const url = useSyncExternalStore(onEnvironmentDomainChange, () =>
    withAPIBaseURL('/')
  )
  const [attempt, setAttempt] = useState(0)
  const [live, setLive] = useState<typeof bundledEndpoints | null>()
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setLive(undefined)
    fetch(url, { signal, credentials: 'omit' })
      .then(async (response) =>
        response.ok ? schemaEndpoints(await response.json()) : []
      )
      .then((items) => {
        if (!signal.aborted) setLive(items.length ? items : null)
      })
      .catch(() => {
        if (!signal.aborted) setLive(null)
      })
    return () => controller.abort()
  }, [url, attempt])
  return {
    endpoints: live ?? bundledEndpoints,
    failed: live === null,
    retry: () => setAttempt((value) => value + 1),
  }
}

type Lookup = { topic: string; query: string; workflow?: APIWorkflow }
type Placement = NonNullable<GlobalAreaProps['placement']>

// Each tab owns an arrangement per workspace. Duplicated panes within
// that arrangement have distinct placement IDs.
const lookups = new WeakMap<
  Placement['arrangement'],
  Map<string, Signal<Lookup>>
>()

export function ApiReference({ placement }: GlobalAreaProps) {
  const { arrangement, id } = placement ?? {}
  const lookup = useMemo(() => {
    const empty = () => signal<Lookup>({ topic: '', query: '' })
    if (!arrangement || !id) return empty()
    let panes = lookups.get(arrangement)
    if (!panes) {
      panes = new Map()
      lookups.set(arrangement, panes)
    }
    let state = panes.get(id)
    if (!state) {
      state = empty()
      panes.set(id, state)
    }
    return state
  }, [arrangement, id])
  const { topic, query, workflow } = useSyncExternalStore(
    (notify) => lookup.subscribe(notify),
    () => lookup.peek()
  )
  function update(changes: Partial<Lookup>) {
    lookup.value = { ...lookup.peek(), ...changes }
  }
  const { endpoints, failed, retry } = useEndpoints()
  const pane = useRef<HTMLElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const terms = query.toLowerCase().trim().split(/\s+/)
  const filtered = endpoints.filter((item) => {
    if (topic && topic !== item.topic) return false
    const text = [item.call, item.title, item.topic].join(' ').toLowerCase()
    return terms.every((term) => text.includes(term))
  })
  function explore(group?: APIWorkflow) {
    update({ workflow: group, topic: group?.title ?? '', query: '' })
    if (pane.current) {
      pane.current.scrollTop = 0
      pane.current.focus({ preventScroll: true })
    }
  }
  function focusSearch() {
    search.current?.focus({ preventScroll: true })
    search.current?.scrollIntoView?.({ block: 'center' })
  }
  function filters(label: string, items: readonly { title: string }[]) {
    return (
      <div role="group" aria-label={label} className={styles.filters}>
        <strong>{label}</strong>
        {items.map(({ title }) => (
          <button
            type="button"
            key={title}
            aria-pressed={topic === title}
            onClick={() => update({ topic: topic === title ? '' : title })}
          >
            {title}
          </button>
        ))}
      </div>
    )
  }
  return (
    <section
      ref={pane}
      className={styles.pane}
      data-reading-surface
      tabIndex={-1}
      aria-label="Explore Zoo APIs"
    >
      <AreaMenu>
        <button type="button" className={styles.jump} onClick={focusSearch}>
          Find an endpoint{' '}
          <CustomIcon name="caretDown" aria-hidden className="h-4 w-4" />
        </button>
      </AreaMenu>
      <div className={styles.body}>
        {workflow && (
          <div className={styles.intro}>
            <button type="button" onClick={() => explore()}>
              ← All Zoo APIs
            </button>
            <p>{workflow.description}</p>
          </div>
        )}
        <ApiEndpoints.Provider value={endpoints}>
          <ApiMap key={workflow?.guide} find={explore} topic={workflow} />
        </ApiEndpoints.Provider>
        {!workflow && (
          <div className={styles.first}>
            <External href="https://api.zoo.dev/ping">
              Make your first API call
            </External>
            <span>Look for “pong” in your browser. No token needed.</span>
          </div>
        )}
        <div className={styles.links}>
          <External href={developerDocs + 'api'}>API docs</External>
          <External href={developerDocs + 'api/authentication'}>
            Authentication
          </External>
          <External href={developerDocs + 'api/billing'}>
            Endpoint billing
          </External>
          <External href="https://api.zoo.dev/">OpenAPI schema</External>
        </div>
        <div className={styles.index}>
          <h3>Find an endpoint</h3>
          <p>
            An endpoint is one action at a specific address. Search by name,
            method or path.
          </p>
          <input
            ref={search}
            type="search"
            aria-label="Search endpoints"
            placeholder="Try volume or POST /file"
            value={query}
            onChange={(event) => update({ query: event.target.value })}
          />
          {filters('Design and manufacturing', apiWorkflows)}
          {filters(
            'Platform and utilities',
            platformTopics.filter((group) =>
              endpoints.some((item) => item.topic === group.title)
            )
          )}
          <div className={styles.count}>
            <span role="status">
              {filtered.length}{' '}
              {filtered.length === 1 ? 'endpoint' : 'endpoints'}
              {failed && ' · Using saved reference'}
            </span>
            {failed && (
              <button type="button" onClick={retry}>
                Retry refresh
              </button>
            )}
            {(query || topic) && (
              <button
                type="button"
                onClick={() => {
                  update({ topic: '', query: '' })
                  search.current?.focus()
                }}
              >
                Clear filters
              </button>
            )}
          </div>
          {filtered.length === 0 && (
            <p>No matches. Try a different name or clear the filters.</p>
          )}
          <ul>
            {filtered.map((item) => {
              const entry = (
                <span>
                  <code>{item.call}</code>
                  {item.title}
                </span>
              )
              return (
                <li key={item.call}>
                  {item.href ? (
                    <External href={item.href}>{entry}</External>
                  ) : (
                    <div className={styles.unpublished}>
                      {entry}
                      <small>Reference page unavailable</small>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      </div>
    </section>
  )
}
