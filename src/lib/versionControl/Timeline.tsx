import { CustomIcon } from '@src/components/CustomIcon'
import { lanes } from '@src/lib/versionControl/history'
import type { Revision } from '@src/lib/versionControl/registry/contract'
import { useMemo, useState } from 'react'

const formatter = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})
export function dateLabel(value: string) {
  const time = Date.parse(value)
  return Number.isNaN(time) ? value : formatter.format(time)
}
const colors = [
  'var(--vh-accent)',
  'var(--vh-leaf)',
  '#b987ed',
  '#df9647',
  '#56a8cd',
]
function color(lane: number) {
  return lane === 0 ? colors[0] : colors[1 + ((lane - 1) % (colors.length - 1))]
}
const xpos = (n: number) => 10 + n * 14
function Rail({
  row,
  active,
  version,
  columns,
}: {
  row: ReturnType<typeof lanes>['track'][number]
  active: boolean
  version: Revision
  columns: number
}) {
  const x = xpos(row.lane)
  const w = xpos(columns - 1) + 10
  return (
    <svg
      className="vh-rail"
      viewBox={`0 0 ${w} 72`}
      width={w}
      height={72}
      aria-hidden="true"
      strokeWidth={2}
      fill="none"
    >
      {row.pass.map((n) => (
        <path key={`pass${n}`} d={`M${xpos(n)} 0v72`} stroke={color(n)} />
      ))}
      {row.incoming.map((n) => (
        <path
          key={`in${n}`}
          d={`M${xpos(n)} 0 C${xpos(n)} 30 ${x} 11 ${x} 36`}
          stroke={color(n)}
        />
      ))}
      {row.linked && <path d={`M${x} 36v36`} stroke={color(row.lane)} />}
      {row.missing && (
        <path
          d={`M${x} 36v21`}
          stroke={color(row.lane)}
          strokeDasharray="3 3"
        />
      )}
      {active && (
        <circle cx={x} cy="36" r={9} fill={color(row.lane)} opacity=".19" />
      )}
      {version.ancestry === 'legacy_unknown' ? (
        <rect
          x={x - 4}
          y="32"
          width="8"
          height="8"
          rx="1"
          stroke={color(row.lane)}
          fill="var(--vh-paper)"
        />
      ) : (
        <circle
          cx={x}
          cy="36"
          r={version.current ? 5 : 4}
          stroke={color(row.lane)}
          fill={active || version.current ? color(row.lane) : 'var(--vh-paper)'}
        />
      )}
    </svg>
  )
}

type Props = {
  items: readonly Revision[]
  viewing?: string
  selected?: string
  base?: string
  choose: (id: string) => void
  pin: (id: string) => void
}
export function Timeline({
  items,
  viewing,
  selected,
  base,
  choose,
  pin,
}: Props) {
  const [query, search] = useState('')
  const [branches, filter] = useState(false)
  const graph = useMemo(() => lanes(items), [items])
  const filtered = useMemo(() => {
    const token = query.trim().toLowerCase()
    return items.filter(
      (item) =>
        (!branches || !graph.main.has(item.id)) &&
        (!token ||
          `${item.title} ${item.id} ${item.label}`
            .toLowerCase()
            .includes(token))
    )
  }, [items, graph.main, query, branches])
  const visible = useMemo(
    () => (filtered.length === items.length ? graph : lanes(filtered)),
    [filtered, graph, items.length]
  )
  // Disconnected results do not inherit the links of filtered-out versions.
  const compact = visible.width > 6
  return (
    <>
      <div className="vh-find">
        <label>
          <CustomIcon name="search" aria-hidden />
          <input
            placeholder="Find a name or version ID"
            type="search"
            aria-label="Search loaded versions"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <button
          type="button"
          title="Show versions outside the loaded current line"
          aria-label="Other versions only"
          disabled={!graph.main.size}
          aria-pressed={branches}
          onClick={() => filter(!branches)}
        >
          <CustomIcon name="network" aria-hidden />
        </button>
      </div>
      <div className="vh-key">
        <b>Timeline</b>
        <span>
          {filtered.length === items.length
            ? `${items.length} loaded`
            : `${filtered.length} of ${items.length}`}
        </span>
      </div>
      {!filtered.length && items.length > 0 && (
        <p className="vh-muted">No matches in loaded versions.</p>
      )}
      <ol className="vh-list" aria-label="Saved versions">
        {filtered.map((item, i) => {
          const isB = selected === item.id,
            isA = base === item.id
          const row = visible.track[i]
          const hint =
            item.ancestry === 'root'
              ? 'First version'
              : item.parent
                ? `Parent ${item.parent}`
                : 'Parent unknown'
          return (
            <li
              key={item.id}
              data-version={item.id}
              data-selected={isB}
              data-pinned={isA}
            >
              <button
                type="button"
                className="vh-version"
                aria-pressed={isB}
                title={`${item.title} · ${item.id}\n${hint}`}
                onClick={() => choose(item.id)}
              >
                {compact ? (
                  <span
                    className="vh-dot"
                    style={{ background: color(row.lane) }}
                  />
                ) : (
                  <Rail
                    row={row}
                    columns={visible.width}
                    version={item}
                    active={isB || isA}
                  />
                )}
                <span className="vh-meta">
                  <span className="vh-name">
                    <strong>{item.title}</strong>
                    {item.current && (
                      <span className="vh-current">Current</span>
                    )}
                    {viewing === item.id && (
                      <span className="vh-current">Viewing</span>
                    )}
                  </span>
                  <span className="vh-when">
                    <time dateTime={item.createdAt}>
                      {dateLabel(item.createdAt)}
                    </time>
                    <code>{item.label}</code>
                  </span>
                </span>
              </button>
              {isB ? (
                <span className="vh-letter">
                  {base ? 'B' : <CustomIcon name="checkmark" aria-hidden />}
                </span>
              ) : (
                <button
                  type="button"
                  className="vh-pin"
                  aria-label={
                    (isA ? 'Remove comparison ' : 'Compare with ') + item.label
                  }
                  title={isA ? 'Stop comparing' : 'Use as comparison A'}
                  aria-pressed={isA}
                  onClick={() => pin(item.id)}
                >
                  {isA ? 'A' : <CustomIcon name="plus" aria-hidden />}
                </button>
              )}
            </li>
          )
        })}
      </ol>
      {compact && (
        <small>Showing markers only for this many parallel paths.</small>
      )}
    </>
  )
}
