import type { AttachmentRef, MlCopilotFile } from '@kittycad/lib'
import { useSignals } from '@preact/signals-react/runtime'
import {
  lazy,
  Suspense,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { ProjectZookeeperContext } from '@src/lib/zookeeper/components/ProjectZookeeperContext'
import {
  type Asset,
  chatAsset,
  projectAssets,
} from '@src/lib/zookeeper/simulation/assets'
import {
  fields,
  fieldNames,
  isField,
  isPlot,
  readSummary,
  type Run,
  type Outlet,
} from '@src/lib/zookeeper/simulation/run'
import {
  getZookeeperAttachmentKey,
  type ZookeeperAttachmentFetchState,
} from '@src/lib/zookeeper/zookeeperManagerMachine'
import styles from './SimulationCard.module.css'

const FieldView = lazy(() => import('@src/lib/zookeeper/simulation/FieldView'))
type Props = {
  run: Run
  attachmentFetches?: Record<string, ZookeeperAttachmentFetchState>
  onFetchAttachment?: (ref: AttachmentRef) => void
}

function Split({ outlets }: { outlets: Outlet[] }) {
  return (
    <div className={styles.split} aria-label="Outlet flow">
      <div>
        {outlets.map((o) => (
          <span key={o.name}>
            {o.name} <strong>{(100 * o.fraction).toFixed(1)}%</strong>
          </span>
        ))}
      </div>
      <div aria-hidden>
        {outlets.map((o) => (
          <i style={{ flex: o.fraction }} key={o.name} />
        ))}
      </div>
    </div>
  )
}

function Plot({ asset }: { asset: Asset }) {
  const [url, setUrl] = useState<string>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    let image: string | undefined
    void asset
      .read()
      .then((bytes) => {
        if (!active) return
        image = URL.createObjectURL(
          new Blob([bytes.slice()], { type: 'image/png' })
        )
        setUrl(image)
      })
      .catch(() => {
        if (active) setFailed(true)
      })
    return () => {
      active = false
      if (image) URL.revokeObjectURL(image)
    }
  }, [asset])
  return (
    <div className={styles.viewport}>
      {failed ? (
        'Image unavailable'
      ) : url ? (
        <img alt={asset.name} src={url} onError={() => setFailed(true)} />
      ) : (
        'Loading plot…'
      )}
    </div>
  )
}

function download(asset: Asset) {
  return asset.read().then((bytes) => {
    const a = document.createElement('a')
    a.download = asset.name
    a.href = URL.createObjectURL(
      new Blob([bytes.slice()], { type: 'application/octet-stream' })
    )
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  })
}

function resolvedFile(
  file: MlCopilotFile,
  fetches: Props['attachmentFetches']
) {
  const state =
    file.attachment_ref &&
    fetches?.[getZookeeperAttachmentKey(file.attachment_ref)]
  return state?.status === 'loaded' ? state.file : file
}

export function SimulationCard({
  run,
  attachmentFetches,
  onFetchAttachment,
}: Props) {
  useSignals()
  const chat = useContext(ProjectZookeeperContext)
  const opening = chat?.opening
  const files = chat?.files?.value
  const contents = opening?.project.value.contents
  const { directory, job } = run
  const saved = useMemo(
    () =>
      opening && files && directory && contents
        ? projectAssets(opening, files, directory)
        : [],
    [opening, files, contents, directory]
  )
  const { entries, pending } = useMemo(() => {
    const entries = new Map(saved.map((a) => [a.name, a]))
    const pending: MlCopilotFile[] = []
    for (const file of run.files) {
      const fetched = resolvedFile(file, attachmentFetches)
      const stored = entries.get(file.name)
      if (!fetched.data.length) {
        if (!stored) pending.push(file)
        continue
      }
      const fallback = chatAsset(fetched)
      // Prefer the saved copy. A matching chat export still works after a file moves.
      entries.set(
        file.name,
        stored
          ? {
              ...stored,
              read: () => stored.read().catch(() => fallback.read()),
            }
          : fallback
      )
    }
    return { entries, pending }
  }, [run.files, saved, attachmentFetches])
  const container = useRef<HTMLElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [visible, setVisible] = useState(false)
  const [failed, setFailed] = useState('')
  const [metrics, setMetrics] = useState<{
    source: Asset
    summary: ReturnType<typeof readSummary>
  }>()
  const [report, setReport] = useState<{
    source: Asset
    limits: string
    incomplete: boolean
  }>()
  const [field, setField] = useState('')
  const [view, setView] = useState<'plot' | '3d'>()
  const summaryFile = entries.get('summary.json')
  const reportFile = entries.get('report.md')
  const summary = metrics?.source === summaryFile ? metrics?.summary : undefined
  const details = report?.source === reportFile ? report : undefined
  useEffect(() => {
    if (!visible || !reportFile) return
    let active = true
    void reportFile
      .read()
      .then((bytes) => {
        if (!active) return
        const text = new TextDecoder().decode(bytes)
        const incomplete = /^# Analysis incomplete(?:\r?\n|$)/.test(text)
        const limits =
          text
            .split(/^## Limits\s*$/m)[1]
            ?.split(/^## /m)[0]
            .trim() ?? ''
        setReport({ source: reportFile, limits, incomplete })
      })
      .catch(() => {
        if (active) setReport(undefined)
      })
    return () => {
      active = false
    }
  }, [visible, reportFile])
  useEffect(() => {
    if (!container.current || !window.IntersectionObserver) {
      setVisible(true)
      return
    }
    const observer = new IntersectionObserver(
      ([entry]) => setVisible(entry.isIntersecting),
      { rootMargin: '120px' }
    )
    observer.observe(container.current)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (!visible || !summaryFile) return
    let active = true
    void summaryFile
      .read()
      .then((bytes) => {
        const parsed = readSummary(
          JSON.parse(new TextDecoder().decode(bytes)),
          job
        )
        if (active) setMetrics({ source: summaryFile, summary: parsed })
      })
      .catch(() => {
        if (active) setMetrics(undefined)
      })
    return () => {
      active = false
    }
  }, [job, summaryFile, visible])
  const volume = entries.get('fields.vtu')
  const [discovered, setDiscovered] = useState<{
    source: Asset
    names: string[]
  }>()
  const decoded = discovered?.source === volume ? discovered?.names : undefined
  const available = new Set<string>(
    fieldNames.filter(
      (name) =>
        entries.has(name + '.obj') ||
        entries.has(name + '.png') ||
        (volume &&
          (decoded
            ? decoded.includes(name)
            : summary?.peaks.some((peak) => peak.name === name)))
    )
  )
  for (const name of entries.keys())
    if (isPlot(name)) available.add(name.slice(0, -4))
  const selected = available.has(field) ? field : [...available][0]
  // A partial save can still contain the volume without either its plots or metrics.
  const discover = !selected && !!volume
  const plot =
    entries.get(selected + '.png') ??
    Array.from(entries.values()).find(
      (a) => isPlot(a.name) && a.name.slice(0, -4) === selected
    )
  const mesh = entries.get(selected + '.obj')
  const canInspect =
    discover ||
    (isField(selected) &&
      !!(mesh || (volume && (!decoded || decoded.includes(selected)))))
  const deferred =
    !plot &&
    canInspect &&
    view !== '3d' &&
    ((volume ?? mesh)?.size ?? 0) > 2 * 1024 * 1024
  const inspect =
    canInspect &&
    (!plot ||
      view === '3d' ||
      (!view && volume && volume.size < 2 * 1024 * 1024))
  const label = (name: string) =>
    isField(name) ? fields[name].label : name.replaceAll('_', ' ')
  const toggle = () => {
    const el = dialog.current
    if (!el) return
    el.close()
    if (expanded) el.show()
    else el.showModal()
    setExpanded(!expanded)
  }
  const count = entries.size + pending.length
  return (
    <article
      className={styles.card}
      ref={container}
      aria-label="Simulation result"
    >
      <header>
        <strong>
          {details?.incomplete
            ? 'Simulation incomplete'
            : summary?.outlets.length
              ? 'Outlet flow'
              : 'Simulation'}
        </strong>
        <span>
          {saved.length
            ? 'Project files'
            : run.files.length
              ? 'Chat files'
              : 'Files unavailable'}
        </span>
      </header>
      {summary &&
        !details?.incomplete &&
        (summary.outlets.length ? (
          <Split outlets={summary.outlets} />
        ) : summary.peaks.length > 0 ? (
          <div className={styles.metrics}>
            {summary.peaks.map(({ name, max }) => (
              <span key={name}>
                {name === 'pressure'
                  ? 'Peak wall pressure'
                  : name === 'velocity'
                    ? 'Peak slice speed'
                    : 'Peak ' + fields[name].label.toLowerCase()}{' '}
                <strong>
                  {Number(max.toPrecision(4))} {fields[name].unit}
                </strong>
              </span>
            ))}
          </div>
        ) : null)}
      {details?.incomplete && (
        <p className={styles.metrics}>
          {details.limits || 'See the saved diagnostic report.'}
        </p>
      )}
      {(selected || discover) && (
        <dialog
          open
          ref={dialog}
          aria-label="Inspect simulation"
          onCancel={(e) => {
            e.preventDefault()
            toggle()
          }}
        >
          <div className={styles.toolbar}>
            {available.size > 2 ? (
              <select
                aria-label="Field"
                value={selected}
                onChange={(e) => setField(e.target.value)}
              >
                {[...available].map((name) => (
                  <option key={name} value={name}>
                    {label(name)}
                  </option>
                ))}
              </select>
            ) : (
              <div>
                {[...available].map((name) => (
                  <button
                    type="button"
                    aria-pressed={name === selected}
                    key={name}
                    onClick={() => setField(name)}
                  >
                    {label(name)}
                  </button>
                ))}
              </div>
            )}
            {canInspect && plot && (
              <div>
                <button
                  type="button"
                  aria-pressed={!inspect}
                  onClick={() => setView('plot')}
                >
                  Image
                </button>
                <button
                  type="button"
                  aria-pressed={!!inspect}
                  onClick={() => setView('3d')}
                >
                  3D
                </button>
              </div>
            )}
            <button
              type="button"
              aria-label={expanded ? 'Close expanded view' : 'Expand result'}
              onClick={toggle}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                aria-hidden
              >
                <path
                  d={
                    expanded
                      ? 'M3 3l10 10M13 3L3 13'
                      : 'M2 6V2h4m4 0h4v4m0 4v4h-4m-4 0H2v-4'
                  }
                />
              </svg>
            </button>
          </div>
          {deferred ? (
            <div className={styles.viewport}>
              <button type="button" onClick={() => setView('3d')}>
                Load 3D field
              </button>
            </div>
          ) : visible || expanded ? (
            inspect ? (
              <Suspense
                fallback={
                  <div className={styles.viewport}>Loading viewer…</div>
                }
              >
                <FieldView
                  viewport={styles.viewport}
                  volume={volume}
                  mesh={mesh}
                  field={isField(selected) ? selected : undefined}
                  onFields={setDiscovered}
                />
              </Suspense>
            ) : plot ? (
              <Plot key={plot.name} asset={plot} />
            ) : null
          ) : (
            <div className={styles.viewport} />
          )}
        </dialog>
      )}
      {count > 0 && (
        <details>
          <summary>
            {count} {count === 1 ? 'file' : 'files'}
            {details?.limits && !details.incomplete ? ' · Limits' : ''}
          </summary>
          {details?.limits && !details.incomplete && <p>{details.limits}</p>}
          {directory && saved.length > 0 && <small>{directory}</small>}
          {Array.from(entries.values()).map((asset) => (
            <button
              type="button"
              key={asset.name}
              onClick={() => {
                setFailed('')
                void download(asset).catch(() => setFailed(asset.name))
              }}
            >
              ↓ {asset.name}
              {failed === asset.name ? ' · Download failed' : ''}
            </button>
          ))}
          {pending.map((file) => {
            const ref = file.attachment_ref
            const status =
              ref && attachmentFetches?.[getZookeeperAttachmentKey(ref)]?.status
            const missing =
              !ref ||
              !onFetchAttachment ||
              file.metadata?.zoo_replay_error === 'attachment_unavailable'
            return (
              <button
                type="button"
                disabled={missing || status === 'loading'}
                key={file.name}
                onClick={() => ref && onFetchAttachment?.(ref)}
              >
                {file.name} ·{' '}
                {missing
                  ? 'Unavailable'
                  : status === 'loading'
                    ? 'Loading…'
                    : status === 'error'
                      ? 'Retry'
                      : 'Load attachment'}
              </button>
            )
          })}
        </details>
      )}
    </article>
  )
}
