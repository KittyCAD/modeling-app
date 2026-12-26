import { CustomIcon } from '@src/components/CustomIcon'
import {
  bytes,
  type Changes,
  canRead,
  compareFiles,
  compareText,
  type FilePair,
  sizes,
} from '@src/lib/versionControl/history'
import type {
  RevisionTools,
  Snapshot,
} from '@src/lib/versionControl/registry/contract'
import { useQuery } from '@src/lib/versionControl/resource'
import { useCallback, useMemo, useState } from 'react'

function Patch({ changes, compare }: { changes: Changes; compare: boolean }) {
  const [all, expand] = useState(false)
  const any = changes.added + changes.removed > 0
  const fold = compare && any && changes.lines.length > 20
  const visible = useMemo(() => {
    if (!fold || all) {
      return
    }
    const lines = new Set<number>()
    changes.lines.forEach((line, i) => {
      if (line.kind !== 'same') {
        for (let offset = -3; offset <= 3; offset++) {
          lines.add(i + offset)
        }
      }
    })
    return lines
  }, [changes, all, fold])
  return (
    <>
      {compare && (
        <div className="vh-totals">
          {any ? (
            <>
              <b className="vh-add">+{changes.added}</b>
              <b className="vh-remove">−{changes.removed}</b>
            </>
          ) : (
            <span>Identical text</span>
          )}
          {fold && (
            <button type="button" onClick={() => expand(!all)}>
              {all ? 'Changes only' : 'Show full file'}
            </button>
          )}
        </div>
      )}
      <section
        className="vh-code"
        aria-label={compare ? 'Line changes' : 'File contents'}
      >
        {!changes.lines.length && <span>Empty file</span>}
        {changes.lines.map((line, i) => {
          const key = `${String(line.before)}/${line.after}`
          if (visible && !visible.has(i)) {
            if (i && !visible.has(i - 1)) {
              return null
            }
            return (
              <button type="button" key={key} onClick={() => expand(true)}>
                ··· Show unchanged lines
              </button>
            )
          }
          const sign =
            line.kind === 'remove' ? '−' : line.kind === 'add' ? '+' : ' '
          return (
            <div key={key} data-change={line.kind}>
              {compare && <span>{line.before}</span>}
              <span>{line.after}</span>
              <span>{compare ? sign : ''}</span>
              <code>
                {line.tokens?.map((token) =>
                  token.changed ? (
                    <mark key={token.offset}>{token.text}</mark>
                  ) : (
                    token.text
                  )
                ) ?? line.text}
                {line.last && <small> No final newline</small>}
              </code>
            </div>
          )
        })}
      </section>
    </>
  )
}

type Selection = { a?: Snapshot; b: Snapshot; tools: RevisionTools }
function Text({ a, b, tools, pair }: { pair: FilePair } & Selection) {
  const [attempt, retry] = useState(0)
  const query = useQuery(
    useCallback(
      async (signal: AbortSignal) => {
        signal.throwIfAborted()
        const [left, right] = await Promise.all([
          a && pair.a ? tools.contents(a.id, pair.a, signal) : undefined,
          pair.b ? tools.contents(b.id, pair.b, signal) : undefined,
        ])
        signal.throwIfAborted()
        return compareText(left, right, Boolean(a))
      },
      [pair, tools, a, b]
    ),
    attempt
  )
  if (query.state === 'loading') {
    return <output>Loading file…</output>
  }
  if (query.state === 'error') {
    return (
      <p role="alert">
        File unavailable.{' '}
        <button type="button" onClick={() => retry(attempt + 1)}>
          Retry file
        </button>
      </p>
    )
  }
  if (query.value instanceof Error) {
    return <p>{query.value.message}</p>
  }
  return query.value ? <Patch changes={query.value} compare={!!a} /> : null
}
export function Files({ a, b, tools }: Selection) {
  const pairs = useMemo(() => compareFiles(b, a), [a, b])
  const [picked, choose] = useState('')
  const [unchanged, show] = useState(false)
  const [term, search] = useState('')
  const count = pairs.filter(
    (p) =>
      p.change === 'Modified' || p.change === 'Added' || p.change === 'Removed'
  ).length
  const unknown = pairs.filter((p) => p.change === 'Unverified').length
  const hidden = pairs.filter((p) => p.change === 'Unchanged').length
  const displayed = pairs.filter(
    (p) =>
      (!a || unchanged || p.change !== 'Unchanged') &&
      p.path.toLowerCase().includes(term.trim().toLowerCase())
  )
  const selected = displayed.find((p) => p.path === picked) ?? displayed[0]
  const why = selected && canRead(selected)
  return (
    <section className="vh-files" aria-label="Version files">
      <header>
        <strong>{a ? 'File changes' : 'Files'}</strong>
        <span>
          {a
            ? `${count} changed${unknown ? ` · ${unknown} unverified` : ''} · ${hidden} unchanged`
            : `${b.files.length} files · ${sizes(bytes(b))}`}
        </span>
        {!!a && !!hidden && (
          <label>
            <input
              type="checkbox"
              checked={unchanged}
              onChange={(e) => show(e.target.checked)}
            />
            Show unchanged
          </label>
        )}
      </header>
      <div className="vh-file-pair">
        <div className="vh-entries">
          {pairs.length > 6 && (
            <input
              type="search"
              placeholder="Filter files"
              aria-label="Filter files"
              value={term}
              onChange={(e) => search(e.target.value)}
            />
          )}
          {displayed.map((pair) => (
            <button
              type="button"
              key={pair.path}
              onClick={() => choose(pair.path)}
              aria-pressed={pair.path === selected?.path}
              title={pair.path}
            >
              <CustomIcon
                name={pair.path.endsWith('.kcl') ? 'kcl' : 'file'}
                aria-hidden
              />
              <span>{pair.path}</span>
              <small data-change={pair.change}>
                {a ? pair.change : sizes(pair.b?.bytes ?? 0)}
              </small>
            </button>
          ))}
          {!displayed.length && (
            <p className="vh-muted">
              {term
                ? 'No files match.'
                : hidden
                  ? 'All files are unchanged.'
                  : 'No files.'}
            </p>
          )}
        </div>
        {selected && (
          <div className="vh-patch">
            <header>
              <strong title={selected.path}>{selected.path}</strong>
              {selected.a && <span>{sizes(selected.a.bytes)}</span>}
              {selected.a && selected.b && <span>→</span>}
              {selected.b && <span>{sizes(selected.b.bytes)}</span>}
            </header>
            {selected.change === 'Unverified' && (
              <small>
                Missing checksum. Compare the contents below when available.
              </small>
            )}
            {why ? (
              <p className="vh-muted">{why}</p>
            ) : (
              <Text
                key={selected.path}
                a={a}
                b={b}
                tools={tools}
                pair={selected}
              />
            )}
          </div>
        )}
      </div>
    </section>
  )
}
