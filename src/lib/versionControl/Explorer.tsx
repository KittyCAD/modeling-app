import { computed } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import { Link } from '@src/lib/navigation/NavigationView'
import { Files } from '@src/lib/versionControl/Files'
import { addPage } from '@src/lib/versionControl/history'
import { Preview } from '@src/lib/versionControl/Preview'
import type {
  HistoryCatalog,
  HistorySurface,
  Revision,
  RevisionPage,
  RevisionTools,
  Saved,
  SaveRequest,
  VersionHistoryContribution,
  VersionHistorySource,
} from '@src/lib/versionControl/registry/contract'
import { downloadBlob, useQuery } from '@src/lib/versionControl/resource'
import { Save } from '@src/lib/versionControl/Save'
import { dateLabel, Timeline } from '@src/lib/versionControl/Timeline'
import { VersionHistory } from '@src/lib/versionControl/VersionHistory'
import {
  newWorkspaceTabHistory,
  projectWorkspaceHref,
} from '@src/lib/workspaces/tabs'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import '@src/lib/versionControl/history.css'

export default function Explorer(props: HistorySurface) {
  const [provider, select] = useState('')
  const providers =
    'sources' in props
      ? props.sources.map((s) => s.provider)
      : props.providers.filter((p) => p.catalog)
  const current = providers.find((p) => p.id === provider) ?? providers[0]
  const bound =
    'sources' in props
      ? props.sources.find((s) => s.provider.id === current?.id)
      : undefined
  return (
    <div className="vh-root">
      {providers.length > 1 && (
        <select
          aria-label="History source"
          value={current.id}
          onChange={(e) => select(e.currentTarget.value)}
        >
          {providers.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      )}
      {!current ? (
        <div className="vh-empty">
          <CustomIcon name="cloud" aria-hidden />
          <strong>No cloud history for this project</strong>
          <span>
            Choose a cloud project from Home to review its saved versions.
          </span>
        </div>
      ) : bound ? (
        <Bound key={current.id} source={bound.source} provider={current} />
      ) : (
        <Library key={current.id} provider={current} />
      )}
    </div>
  )
}

function Library({ provider }: { provider: VersionHistoryContribution }) {
  useSignals()
  const live = useMemo(() => computed(() => provider.catalog?.()), [provider])
  const catalog = live.value
  return catalog ? (
    <Inventory key={catalog.owner} provider={provider} catalog={catalog} />
  ) : null
}
function Inventory({
  catalog,
  provider,
}: {
  catalog: HistoryCatalog
  provider: VersionHistoryContribution
}) {
  const [picked, choose] = useState('')
  const [attempt, reload] = useState(0)
  const list = useQuery(catalog.projects, attempt)
  const projects = list.state === 'ready' ? list.value : []
  const selected = projects.find((p) => p.id === picked) ?? projects[0]
  const id = selected?.id
  const source = useMemo(
    () => (id ? catalog.byId(id) : undefined),
    [catalog, id]
  )
  return (
    <>
      <div className="vh-library">
        <CustomIcon name="cloud" aria-hidden />
        <b>{provider.label}</b>
        <select
          aria-label="Cloud project"
          value={id ?? ''}
          onChange={(e) => choose(e.target.value)}
          disabled={!id}
        >
          {!id && (
            <option value="">
              {list.state === 'loading'
                ? 'Loading projects…'
                : 'Select a project'}
            </option>
          )}
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title} · {p.id.slice(-8)}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => reload(attempt + 1)}
          aria-label="Refresh cloud projects"
          title="Refresh cloud projects"
          disabled={list.state === 'loading'}
        >
          <CustomIcon name="refresh" aria-hidden />
        </button>
        {source?.tools && (
          <Link
            to={projectWorkspaceHref(source.tools.workspace())}
            state={newWorkspaceTabHistory}
          >
            Open project <CustomIcon name="arrowRight" aria-hidden />
          </Link>
        )}
      </div>
      {source ? (
        <Bound provider={provider} source={source} />
      ) : (
        <div className="vh-empty">
          {list.state === 'loading'
            ? 'Loading cloud projects…'
            : list.state === 'error'
              ? 'Could not load projects. Check your connection and refresh.'
              : 'No saved cloud projects in this account.'}
        </div>
      )}
    </>
  )
}
function Bound({
  source,
  provider,
}: {
  source: VersionHistorySource
  provider: VersionHistoryContribution
}) {
  if (!source.tools) {
    return <VersionHistory sources={[{ source, provider }]} />
  }
  return (
    <Browser
      key={JSON.stringify([source.projectId, source.owner, source.viewing])}
      source={source}
      tools={source.tools}
    />
  )
}

function Browser({
  source,
  tools,
}: {
  source: VersionHistorySource
  tools: RevisionTools
}) {
  const [page, update] = useState<RevisionPage>({ items: [] })
  const [query, load] = useState<{
    cursor?: string
    focus?: string
    refresh: number
  }>({ refresh: 0 })
  const [status, set] = useState<'loading' | 'failed' | 'ok'>('loading')
  const [selected, select] = useState(source.viewing)
  const [base, pin] = useState<string>()
  const [mode, show] = useState<SaveRequest['kind']>()
  const [receipt, notify] = useState<{ result: Saved; title: string }>()
  const [prompt, suggest] = useState(false)
  const cursors = useRef(new Set<string>())
  const loading = status === 'loading'
  const access = useQuery(tools.access, query.refresh)
  const rights = access.state === 'ready' ? access.value : undefined
  useEffect(() => {
    const controller = new AbortController()
    const { cursor, focus } = query
    void source.list(cursor, controller.signal).then(
      (result) => {
        if (controller.signal.aborted) {
          return
        }
        if (!cursor) {
          cursors.current.clear()
        } else {
          cursors.current.add(cursor)
        }
        const next = result.nextCursor
        const nextCursor = next && cursors.current.has(next) ? undefined : next
        update((previous) =>
          addPage(previous, { ...result, nextCursor }, cursor)
        )
        if (!cursor) {
          select(
            (id) =>
              [focus, id, source.viewing].find(
                (v) => v && result.items.some((r) => r.id === v)
              ) ??
              result.items.find((v) => v.current)?.id ??
              result.items[0]?.id
          )
          pin((id) => (result.items.some((v) => v.id === id) ? id : undefined))
        }
        set('ok')
      },
      () => {
        if (!controller.signal.aborted) {
          set('failed')
        }
      }
    )
    return () => controller.abort()
  }, [query, source])
  const b = page.items.find((r) => r.id === selected) ?? page.items[0]
  const a = page.items.find((r) => r.id === base && r.id !== b?.id)
  function refresh(focus?: string) {
    set('loading')
    load({ refresh: query.refresh + 1, focus })
  }
  function choose(id: string) {
    if (id === a?.id) {
      pin(b?.id)
    }
    select(id)
  }
  function compare(id?: string) {
    pin(id === a?.id ? undefined : id)
    suggest(false)
  }
  function target() {
    if (a) {
      compare()
      return
    }
    const parent = b?.parent && page.items.find((item) => item.id === b.parent)
    if (parent) {
      compare(parent.id)
    } else {
      suggest(!prompt)
    }
  }
  function saved(result: Saved, title: string) {
    notify({ result, title })
    show(undefined)
    if (result.kind === 'checkpoint') {
      pin(undefined)
      refresh(result.id)
    }
  }
  return (
    <div className="vh-browser">
      <aside className="vh-tree">
        <div className="vh-heading">
          <h2>Version history</h2>
          <button
            type="button"
            onClick={() => refresh()}
            title="Refresh version history"
            aria-label="Refresh version history"
            disabled={loading}
          >
            <CustomIcon name="refresh" aria-hidden />
          </button>
        </div>
        <div className="vh-scroll">
          <Timeline
            items={page.items}
            viewing={source.viewing}
            base={a?.id}
            selected={b?.id}
            choose={(id) => (prompt && id !== b?.id ? compare(id) : choose(id))}
            pin={compare}
          />
          {loading && <output>Loading versions…</output>}
          {status === 'failed' && (
            <p role="alert">
              Could not load versions.{' '}
              <button
                type="button"
                onClick={() => {
                  set('loading')
                  load({ ...query })
                }}
              >
                Retry
              </button>
            </p>
          )}
          {status === 'ok' && page.nextCursor && (
            <button
              type="button"
              className="vh-more"
              onClick={() => {
                set('loading')
                load({ cursor: page.nextCursor, refresh: query.refresh })
              }}
            >
              Load older versions <CustomIcon name="caretDown" aria-hidden />
            </button>
          )}
          {status === 'ok' && !page.items.length && (
            <p className="vh-muted">No versions saved.</p>
          )}
        </div>
        <div className="vh-note">
          <CustomIcon name="network" aria-hidden />
          <span>
            Lines connect recorded parents. Select <b>+</b> to compare with
            another save.
          </span>
        </div>
      </aside>
      <div className="vh-info">
        {receipt && (
          <output className="vh-receipt">
            <CustomIcon name="checkmark" aria-hidden />
            <span>
              {receipt.result.kind === 'checkpoint'
                ? 'Checkpoint saved'
                : 'Workspace created'}{' '}
              · {receipt.title}
            </span>
            <Link
              state={newWorkspaceTabHistory}
              to={projectWorkspaceHref(
                receipt.result.kind === 'workspace'
                  ? tools.workspace(receipt.result.id)
                  : source.destination(receipt.result.id)
              )}
            >
              {receipt.result.kind === 'workspace'
                ? 'Open workspace'
                : 'Open checkpoint'}
            </Link>
            <button
              type="button"
              aria-label="Dismiss confirmation"
              onClick={() => notify(undefined)}
            >
              <CustomIcon name="close" aria-hidden />
            </button>
          </output>
        )}
        {b ? (
          <>
            <div className="vh-actions">
              <button
                type="button"
                aria-pressed={Boolean(a) || prompt}
                onClick={target}
                disabled={page.items.length < 2}
              >
                <CustomIcon name="split" aria-hidden />
                {a ? 'End comparison' : prompt ? 'Cancel' : 'Compare'}
              </button>
              <span className="vh-spacer" />
              <button
                type="button"
                disabled={!rights?.checkpoint || loading}
                onClick={() => show('checkpoint')}
              >
                <CustomIcon name="floppyDiskArrow" aria-hidden />
                Create checkpoint
              </button>
              <button
                type="button"
                className="vh-primary"
                disabled={!rights?.workspace || loading}
                onClick={() => show('workspace')}
                title="Restore as an editable copy"
              >
                <CustomIcon name="folderPlus" aria-hidden />
                Create workspace
              </button>
            </div>
            {prompt && (
              <p className="vh-prompt">
                Choose another saved version in the timeline as the starting
                point.
              </p>
            )}
            {access.state === 'error' && (
              <p role="alert">
                Could not verify access. Refresh to enable saving.
              </p>
            )}
            {rights && !rights.checkpoint && (
              <p className="vh-prompt">
                Read-only access. Saving a checkpoint or workspace requires edit
                permission.
              </p>
            )}
            {rights?.checkpoint && !rights.workspace && (
              <p className="vh-prompt">
                The source library is unknown. A copy cannot be created here.
              </p>
            )}
            <Review
              key={JSON.stringify([a?.id, b.id, query.refresh])}
              a={a}
              b={b}
              tools={tools}
              source={source}
              swap={() => {
                if (a) {
                  choose(a.id)
                }
              }}
            />
            {mode && rights && (
              <Save
                version={b}
                tools={tools}
                access={rights}
                kind={mode}
                owner={source.owner}
                close={() => show(undefined)}
                saved={saved}
              />
            )}
          </>
        ) : (
          <div className="vh-empty">
            <CustomIcon name="floppyDiskArrow" aria-hidden />
            Select a saved version to review.
          </div>
        )}
      </div>
    </div>
  )
}

type ReviewProps = {
  source: VersionHistorySource
  tools: RevisionTools
  a?: Revision
  b: Revision
  swap: () => void
}
function Review({ source, tools, a, b, swap }: ReviewProps) {
  const [attempt, retry] = useState(0)
  const [tab, set] = useState<'preview' | 'files'>('preview')
  const snapshots = useQuery(
    useCallback(
      (signal: AbortSignal) =>
        Promise.all([
          a ? tools.inspect(a.id, signal) : undefined,
          tools.inspect(b.id, signal),
        ]),
      [tools, a, b]
    ),
    attempt
  )
  const [left, right] = snapshots.state === 'ready' ? snapshots.value : []
  return (
    <div className="vh-review">
      <div className="vh-snapshots">
        {a && (
          <>
            <Version
              source={source}
              tools={tools}
              version={a}
              mark="A"
              description={left?.description}
            />
            <button
              type="button"
              onClick={swap}
              title="Swap comparison"
              aria-label="Swap comparison"
            >
              <CustomIcon name="arrowRotateFullRight" aria-hidden />
            </button>
          </>
        )}
        <Version
          source={source}
          tools={tools}
          version={b}
          mark={a ? 'B' : undefined}
          description={right?.description}
        />
      </div>
      <div className="vh-tabs">
        <button
          type="button"
          onClick={() => set('preview')}
          aria-pressed={tab === 'preview'}
        >
          Model preview
        </button>
        <button
          type="button"
          onClick={() => set('files')}
          aria-pressed={tab === 'files'}
        >
          {a ? 'Compare files' : 'Browse files'}
        </button>
        {a && <span>A → B</span>}
      </div>
      {tab === 'preview' && <Preview a={a} b={b} tools={tools} />}
      {snapshots.state === 'loading' && (
        <output>Reading version details…</output>
      )}
      {snapshots.state === 'error' && (
        <p role="alert">
          Could not read version details.{' '}
          <button type="button" onClick={() => retry(attempt + 1)}>
            Retry details
          </button>
        </p>
      )}
      {right && <Files a={left} b={right} tools={tools} />}
    </div>
  )
}

function Version({
  source,
  tools,
  version,
  mark,
  description,
}: {
  source: VersionHistorySource
  tools: RevisionTools
  version: Revision
  mark?: 'A' | 'B'
  description?: string
}) {
  const [status, set] = useState<'idle' | 'downloading' | 'error'>('idle')
  const abort = useRef<AbortController | undefined>(undefined)
  useEffect(() => () => abort.current?.abort(), [])
  async function archive() {
    if (status === 'downloading') {
      return
    }
    const controller = new AbortController()
    abort.current = controller
    set('downloading')
    try {
      const zip = await tools.archive(version.id, controller.signal)
      if (controller.signal.aborted) {
        return
      }
      downloadBlob(zip, `version-${version.id}.zip`)
      set('idle')
    } catch {
      if (!controller.signal.aborted) {
        set('error')
      }
    }
  }
  return (
    <article className="vh-summary" data-mark={mark}>
      <header>
        {mark && <b>{mark}</b>}
        <h3 title={version.title}>{version.title}</h3>
        {version.current && <span className="vh-current">Current</span>}
      </header>
      <div className="vh-details">
        <code title={version.id}>{version.label}</code>
        <time dateTime={version.createdAt}>{dateLabel(version.createdAt)}</time>
        <span title={version.parent}>
          {version.parent
            ? `Parent ${version.parent.slice(-8)}`
            : version.ancestry === 'root'
              ? 'First version'
              : 'Parent unknown'}
        </span>
      </div>
      {description && <p>{description}</p>}
      <div className="vh-options">
        <Link
          to={projectWorkspaceHref(source.destination(version.id))}
          state={newWorkspaceTabHistory}
          aria-label={`Open ${version.label} read-only`}
        >
          <CustomIcon name="lockClosed" aria-hidden />
          Open read-only
        </Link>
        <button
          type="button"
          aria-label={`Download ${version.label} ZIP`}
          disabled={status === 'downloading'}
          onClick={() => void archive()}
        >
          <CustomIcon name="download" aria-hidden />
          {status === 'downloading' ? 'Downloading…' : 'Download ZIP'}
        </button>
      </div>
      {status === 'error' && <p role="alert">Download failed. Try again.</p>}
    </article>
  )
}
