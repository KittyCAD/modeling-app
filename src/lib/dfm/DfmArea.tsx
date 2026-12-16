import { useEffect, useRef, useState } from 'react'
import {
  dfmSections,
  featureGroups,
  type ReportRow,
  type ReportTab,
  type ReviewReports,
} from './reports'
import styles from './DfmArea.module.css'

export type BodyReview = { id: string; name: string } & (
  | { state: 'pending' }
  | { state: 'failed'; message: string }
  | { state: 'complete'; report: ReviewReports }
)

export interface DfmSource {
  review: (
    signal: AbortSignal,
    publish: (bodies: readonly BodyReview[]) => void
  ) => Promise<Error | undefined>
  focus: (faces: readonly string[]) => Promise<void>
  clearFocus: () => void
}

interface Props {
  source?: DfmSource
  unavailable?: string
}

type Review =
  | { state: 'idle' }
  | { state: 'loading' | 'complete'; bodies: readonly BodyReview[] }
  | { state: 'failed'; message: string }

type Focus = { bodyId: string; row: ReportRow }

export function DfmArea({ source, unavailable }: Props) {
  const [tab, setTab] = useState<ReportTab>('features')
  const active = useRef<AbortController>(null)
  const focusRequest = useRef(0)
  const [review, setReview] = useState<Review>({ state: 'idle' })
  const [focus, setFocus] = useState<Focus>()
  const [focusError, setFocusError] = useState<string>()

  useEffect(() => {
    return () => {
      active.current?.abort()
      source?.clearFocus()
    }
  }, [source])

  function clearFocus() {
    focusRequest.current++
    source?.clearFocus()
    setFocus(undefined)
    setFocusError(undefined)
  }

  async function run() {
    if (!source || review.state === 'loading') return
    const request = new AbortController()
    active.current?.abort()
    active.current = request
    clearFocus()
    setReview({ state: 'loading', bodies: [] })
    let bodies: readonly BodyReview[] = []
    const error = await source
      .review(request.signal, (reports) => {
        bodies = reports
        if (!request.signal.aborted)
          setReview({ state: 'loading', bodies: reports })
      })
      .catch(() => new Error('The model could not be reviewed.'))
    if (request.signal.aborted) return
    setReview(
      error
        ? { state: 'failed', message: error.message }
        : { state: 'complete', bodies }
    )
  }

  async function focusRow(body: BodyReview, row: ReportRow) {
    if (focus?.bodyId === body.id && focus.row.id === row.id) {
      clearFocus()
      return
    }
    const request = ++focusRequest.current
    setFocus({ bodyId: body.id, row })
    setFocusError(undefined)
    if (!row.faceIds.length || row.dfm?.summaryOnly) {
      source?.clearFocus()
      return
    }
    try {
      await source?.focus(row.faceIds)
    } catch {
      if (!active.current?.signal.aborted && focusRequest.current === request)
        setFocusError('The selected faces could not be highlighted.')
    }
  }

  const bodies = 'bodies' in review ? review.bodies : []
  const busy = review.state === 'loading'
  const statuses = [
    { id: 'features', name: 'Features' },
    { id: 'dfm', name: 'DfM' },
  ] as const

  return (
    <section className={styles.area} aria-label="Manufacturing review">
      <div className={styles.controls}>
        <div className={styles.toggle} role="group" aria-label="Report view">
          {statuses.map(({ id, name }) => (
            <button
              aria-pressed={id === tab}
              key={id}
              onClick={() => {
                if (tab !== id) {
                  setTab(id)
                  clearFocus()
                }
              }}
              type="button"
            >
              {name}
            </button>
          ))}
        </div>
        <button
          className={styles.run}
          disabled={!source || busy}
          onClick={() => void run()}
          type="button"
        >
          {busy ? 'Reviewing…' : bodies.length ? 'Run again' : 'Run review'}
        </button>
      </div>
      <div className={styles.content} aria-busy={busy}>
        {review.state === 'idle' && (
          <p className={styles.message}>
            {unavailable ??
              'Run a review to see features and manufacturability findings for each solid.'}
          </p>
        )}
        {busy && !bodies.length && (
          <p className={styles.message} role="status">
            Finding solids…
          </p>
        )}
        {review.state === 'complete' && !bodies.length && (
          <p className={styles.message}>
            This model has no solid bodies to review.
          </p>
        )}
        {review.state === 'failed' && (
          <p className={styles.message} role="alert">
            {review.message}
          </p>
        )}
        {focusError && (
          <p className={styles.message} role="alert">
            {focusError}
          </p>
        )}
        {bodies.map((body) => (
          <section key={body.id} className={styles.body} aria-label={body.name}>
            <header className={styles.bodyHeader}>
              <h3>{body.name}</h3>
              {body.state === 'complete' && (
                <span>{body.report.summary[tab]}</span>
              )}
            </header>
            {body.state === 'pending' && (
              <p className={styles.message} role="status">
                Reviewing solid…
              </p>
            )}
            {body.state === 'failed' && (
              <p className={styles.message} role="alert">
                {body.message}
              </p>
            )}

            {body.state === 'complete' && (
              <ReportGroups
                key={tab}
                tab={tab}
                rows={body.report.rows[tab]}
                selected={focus?.bodyId === body.id ? focus.row.id : undefined}
                onFocus={(row) => void focusRow(body, row)}
              />
            )}
            {body.state === 'complete' && !body.report.rows[tab].length && (
              <p className={styles.message}>
                {tab === 'features'
                  ? 'No features recognized.'
                  : 'No DfM findings reported.'}
              </p>
            )}
          </section>
        ))}
      </div>
    </section>
  )
}

function ReportGroups({
  tab,
  rows,
  selected,
  onFocus,
}: {
  tab: ReportTab
  rows: readonly ReportRow[]
  selected?: string
  onFocus: (row: ReportRow) => void
}) {
  function renderGroup(
    group: { id: string; label: string; rows: readonly ReportRow[] },
    open: boolean
  ) {
    const labels = group.rows.map((row) =>
      tab === 'features'
        ? row.title
        : row.dfm?.approach || row.detail || row.title
    )
    const counts = new Map<string, number>()
    for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1)
    return (
      <details className={styles.group} key={group.id} open={open}>
        <summary>
          {group.label} <span>{group.rows.length}</span>
        </summary>
        <ul className={styles.rows}>
          {group.rows.map((row, index) => {
            const name = labels[index]
            const label =
              counts.get(name) === 1 ? name : `Finding ${index + 1} · ${name}`
            const detail = row.detail !== name ? row.detail : undefined
            const focused = row.id === selected
            return (
              <li className={styles.row} key={row.id}>
                <button
                  aria-pressed={focused}
                  className={styles.rowButton}
                  onClick={() => onFocus(row)}
                  type="button"
                >
                  <span className={styles.rowTitle}>{label}</span>
                  <span className={styles.category}>
                    <span
                      className={styles.dot}
                      style={{ backgroundColor: row.color }}
                    />
                    {row.category}
                  </span>
                </button>
                {(tab === 'features' || focused) &&
                  (detail || row.measurements.length > 0) && (
                    <div className={styles.details}>
                      {detail && <p>{detail}</p>}
                      {row.measurements.length > 0 && (
                        <p>{row.measurements.join(' · ')}</p>
                      )}
                    </div>
                  )}
              </li>
            )
          })}
        </ul>
      </details>
    )
  }

  if (tab === 'features')
    return featureGroups(rows).map((group, index) =>
      renderGroup(group, index === 0)
    )

  return dfmSections(rows).map((section) => (
    <details
      className={styles.bucket}
      key={section.id}
      open={section.id === 'review'}
    >
      <summary>
        {section.label}{' '}
        <span>
          {section.groups.reduce(
            (count, group) => count + group.rows.length,
            0
          )}
        </span>
      </summary>
      {section.groups.map((group, index) =>
        renderGroup(group, section.id === 'review' && index === 0)
      )}
    </details>
  ))
}
