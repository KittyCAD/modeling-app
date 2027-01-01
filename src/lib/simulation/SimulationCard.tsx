import type { AttachmentRef, MlCopilotFile } from '@kittycad/lib'
import { useSignals } from '@preact/signals-react/runtime'
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import {
  type Asset,
  chatAsset,
  projectAssets,
  savedRuns,
} from '@src/lib/simulation/assets'
import {
  fields,
  fieldNames,
  isField,
  isPlot,
  readSummary,
  type Run,
} from '@src/lib/simulation/run'
import {
  getZookeeperAttachmentKey,
  type ZookeeperAttachmentFetchState,
} from '@src/lib/zookeeper/results'
import {
  RunHistory,
  useVisible,
  useReport,
  savedAt,
} from '@src/lib/simulation/RunHistory'
import styles from './SimulationCard.module.css'

const FieldView = lazy(() => import('@src/lib/simulation/FieldView'))
type Props = {
  opening?: OpenProjectSession
  files?: FileOperationsRegistryService
  run: Run
  attachmentFetches?: Record<string, ZookeeperAttachmentFetchState>
  onFetchAttachment?: (ref: AttachmentRef) => void
}

function Plot({ asset, onExpand }: { asset: Asset; onExpand?: () => void }) {
  const scroller = useRef<HTMLDivElement>(null)
  const [zoom, setZoom] = useState(1)
  useEffect(() => {
    const box = scroller.current
    if (!box) return
    if (onExpand) setZoom(1)
    box.scrollLeft = (box.scrollWidth - box.clientWidth) / 2
    box.scrollTop = (box.scrollHeight - box.clientHeight) / 2
  }, [zoom, onExpand])
  const [preview, setPreview] = useState<{ asset: Asset; url: string | null }>()
  const url = preview?.asset === asset ? preview.url : undefined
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
        setPreview({ asset, url: image })
      })
      .catch(() => {
        if (active) setPreview({ asset, url: null })
      })
    return () => {
      active = false
      if (image) URL.revokeObjectURL(image)
    }
  }, [asset])
  return (
    <div className={styles.viewport}>
      {url === null ? (
        'Image unavailable'
      ) : url ? (
        <>
          <div className={styles.plot} ref={scroller}>
            <img
              alt={asset.name}
              src={url}
              onError={() => setPreview({ asset, url: null })}
              style={
                !onExpand
                  ? { width: zoom * 100 + '%', height: zoom * 100 + '%' }
                  : undefined
              }
            />
          </div>
          {onExpand ? (
            <button
              type="button"
              className={styles.openPlot}
              aria-label="Expand plot"
              onClick={onExpand}
            />
          ) : (
            <div className={styles.zoom}>
              <button
                type="button"
                aria-label="Zoom in"
                disabled={zoom >= 4}
                onClick={() => setZoom(zoom + 0.5)}
              >
                +
              </button>
              <button
                type="button"
                aria-label="Zoom out"
                disabled={zoom <= 1}
                onClick={() => setZoom(zoom - 0.5)}
              >
                −
              </button>
              <button
                type="button"
                aria-label="Reset view"
                onClick={() => setZoom(1)}
              >
                Fit
              </button>
            </div>
          )}
        </>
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

export function SimulationCard(props: Props) {
  useSignals()
  const { opening, files } = props
  const contents = opening?.project.value.contents
  const { ref, visible } = useVisible<HTMLElement>()
  const dialog = useRef<HTMLDialogElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [selection, setSelection] = useState<string>()
  const original = props.run
  const saved = useMemo(
    () =>
      opening && files && contents && original.directory
        ? projectAssets(opening, files, original.directory)
        : [],
    [opening, files, contents, original.directory]
  )
  const runs = useMemo(
    () =>
      expanded && opening && files && contents ? savedRuns(opening, files) : [],
    [expanded, opening, files, contents]
  )
  const directory = selection ?? original.directory
  const match = runs.find((r) => r.directory === directory)
  const historical =
    match && match.directory !== original.directory ? match : undefined
  const run = historical
    ? { job: historical.job, directory: historical.directory, files: [] }
    : original
  function toggle() {
    const el = dialog.current
    const card = ref.current
    if (!el || !card) return
    // Keep the chat's scroll range while the modal is outside the card's layout.
    if (!expanded) card.style.height = `${card.offsetHeight}px`
    el.close()
    if (expanded) {
      el.show()
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) opener.current?.focus()
      })
      setSelection(undefined)
    } else el.showModal()
    setExpanded(!expanded)
    if (expanded) card.style.height = ''
  }
  return (
    <article className={styles.card} ref={ref} aria-label="Simulation result">
      <dialog
        open
        ref={dialog}
        aria-label="Inspect simulation"
        onCancel={(e) => {
          e.preventDefault()
          toggle()
        }}
      >
        {expanded && runs.length > 0 && (
          <RunHistory
            runs={runs}
            current={original}
            selected={run}
            select={setSelection}
          />
        )}
        <Inspection
          opener={opener}
          key={run.directory ?? run.job}
          {...props}
          run={run}
          saved={historical?.assets ?? saved}
          expanded={expanded}
          visible={visible || expanded}
          toggle={toggle}
          time={match?.time}
        />
      </dialog>
    </article>
  )
}

function Inspection({
  opener,
  run,
  saved,
  expanded,
  visible,
  toggle,
  time,
  attachmentFetches,
  onFetchAttachment,
}: Props & {
  opener: React.Ref<HTMLButtonElement>
  saved: Asset[]
  expanded: boolean
  visible: boolean
  toggle: () => void
  time?: number
}) {
  const { directory, job } = run
  // Streaming text recreates the run array. Keep each asset stable until its
  // chat file or saved project source changes so the viewer keeps its probe.
  const { stored, exports } = useMemo(
    () => ({
      stored: new Map(saved.map((a) => [a.name, a])),
      exports: new WeakMap<MlCopilotFile, Asset>(),
    }),
    [saved]
  )
  const entries = new Map(stored)
  const pending = new Map<
    string,
    {
      ref?: AttachmentRef
      status?: 'loading' | 'error'
    }
  >()
  for (const file of run.files) {
    const ref = file.attachment_ref
    const fetch = ref && attachmentFetches?.[getZookeeperAttachmentKey(ref)]
    const fetched = fetch?.status === 'loaded' ? fetch.file : file
    const project = stored.get(file.name)
    if (!fetched.data.length) {
      if (!project) {
        const missing =
          fetch?.status === 'loaded' ||
          file.metadata?.zoo_replay_error === 'attachment_unavailable'
        pending.set(file.name, missing ? {} : { ref, status: fetch?.status })
      }
      continue
    }
    let asset = exports.get(fetched)
    if (!asset) {
      const fallback = chatAsset(fetched)
      asset = project
        ? {
            ...project,
            read: (limit) =>
              project.read(limit).catch(() => fallback.read(limit)),
          }
        : fallback
      exports.set(fetched, asset)
    }
    entries.set(file.name, asset)
  }
  const [failed, setFailed] = useState('')
  const [showDetails, setShowDetails] = useState(false)
  const [metrics, setMetrics] = useState<{
    source: Asset
    summary: ReturnType<typeof readSummary>
  }>()
  const [field, setField] = useState('')
  const [view, setView] = useState<'plot' | '3d'>()
  const summaryFile = entries.get('summary.json')
  const reportFile = entries.get('report.md')
  const summary = metrics?.source === summaryFile ? metrics?.summary : undefined
  const details = useReport(visible ? reportFile : undefined)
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
  // Replayed files may have only a reference until the selected preview is visible.
  const names = new Set([...entries.keys(), ...pending.keys()])
  const available = new Set<string>(
    fieldNames.filter(
      (name) =>
        names.has(name + '.obj') ||
        names.has(name + '.png') ||
        (volume &&
          (decoded
            ? decoded.includes(name)
            : summary?.peaks.some((peak) => peak.name === name)))
    )
  )
  const plots = new Map<string, string>()
  for (const name of names) {
    if (!isPlot(name)) continue
    const nameWithoutExtension = name.slice(0, -4)
    plots.set(nameWithoutExtension, name)
    available.add(nameWithoutExtension)
  }
  const selected = available.has(field)
    ? field
    : ([...available].find(
        (name) => names.has(name + '.obj') || decoded?.includes(name)
      ) ?? [...available][0])
  // A partial save can still contain the volume without either its plots or metrics.
  const discover = !selected && !!volume
  const plotName = plots.get(selected)
  const plot = plotName && entries.get(plotName)
  const meshName = selected + '.obj'
  const mesh = entries.get(meshName)
  const hasVolume = volume && (!decoded || decoded.includes(selected))
  const canInspect =
    discover || (isField(selected) && (names.has(meshName) || hasVolume))
  const transfer = !hasVolume && pending.get(meshName)
  const failedTransfer =
    transfer &&
    (!transfer.ref || !onFetchAttachment || transfer.status === 'error')
  const inspect =
    canInspect && (!plotName || view === '3d' || (!view && !failedTransfer))
  const previewName = inspect ? (hasVolume ? undefined : meshName) : plotName
  const preview = previewName ? pending.get(previewName) : undefined
  const { ref, status } = preview ?? {}
  useEffect(() => {
    if (visible && ref && !status) onFetchAttachment?.(ref)
  }, [visible, status, onFetchAttachment, ref])
  const label = (name: string) =>
    isField(name) ? fields[name].label : name.replaceAll('_', ' ')
  const count = names.size
  const filesLabel = count + (count === 1 ? ' file' : ' files')
  const hasPreview = !!selected || discover
  const fileButton = count > 0 && (
    <button
      type="button"
      className={styles.fileButton}
      aria-expanded={showDetails}
      aria-label={'Result details and ' + filesLabel}
      title={'Result details and ' + filesLabel}
      onClick={() => setShowDetails(!showDetails)}
    >
      <CustomIcon name="paperclip" className="w-3.5 h-3.5" />
      {hasPreview ? count : filesLabel}
    </button>
  )
  return (
    <section className={styles.inspection}>
      {expanded && (
        <div className={styles.top}>
          <div>
            <strong>{details?.title || 'Simulation result'}</strong>
            {directory && <span>{savedAt(time)}</span>}
          </div>
          <button
            type="button"
            aria-label="Close expanded view"
            onClick={toggle}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              aria-hidden
            >
              <path d="M3 3l10 10M13 3L3 13" />
            </svg>
          </button>
        </div>
      )}
      {!count && <p className={styles.notice}>Simulation files unavailable</p>}
      {details?.incomplete && (
        <p className={styles.notice}>
          <strong>Simulation incomplete</strong>{' '}
          {details.limits || 'See the saved diagnostic report.'}
        </p>
      )}
      {hasPreview && (
        <>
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
            {canInspect && plotName && (
              <div>
                <button
                  type="button"
                  aria-pressed={!inspect}
                  onClick={() => setView('plot')}
                >
                  2D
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
            {fileButton}
            {!expanded && (
              <button
                type="button"
                ref={opener}
                aria-label="Expand result"
                title="Inspect results and project runs"
                onClick={toggle}
              >
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  aria-hidden
                >
                  <path d="M2 6V2h4m4 0h4v4m0 4v4h-4m-4 0H2v-4" />
                </svg>
              </button>
            )}
          </div>
          {visible && preview ? (
            <div className={styles.viewport}>
              {!ref || !onFetchAttachment ? (
                'Preview unavailable'
              ) : status === 'error' ? (
                <button type="button" onClick={() => onFetchAttachment(ref)}>
                  Retry {previewName}
                </button>
              ) : inspect ? (
                'Loading 3D field…'
              ) : (
                'Loading heatmap…'
              )}
            </div>
          ) : visible ? (
            inspect ? (
              <Suspense
                fallback={
                  <div className={styles.viewport}>Loading viewer…</div>
                }
              >
                <FieldView
                  viewport={styles.viewport}
                  onExpand={expanded ? undefined : toggle}
                  volume={volume}
                  mesh={mesh}
                  field={isField(selected) ? selected : undefined}
                  onFields={setDiscovered}
                  onUnavailable={
                    !view && plotName ? () => setView('plot') : undefined
                  }
                />
              </Suspense>
            ) : plot ? (
              <Plot
                key={plot.name}
                asset={plot}
                onExpand={expanded ? undefined : toggle}
              />
            ) : null
          ) : (
            <div className={styles.viewport} />
          )}
        </>
      )}
      {!hasPreview && count > 0 && (
        <div className={styles.toolbar}>
          {fileButton}
          {!expanded && saved.length > 0 && (
            <button ref={opener} type="button" onClick={toggle}>
              View project runs
            </button>
          )}
          {expanded && !details?.incomplete && (
            <span>No field previews available for this run.</span>
          )}
        </div>
      )}
      {count > 0 && showDetails && (
        <div className={styles.details}>
          {summary && !details?.incomplete && (
            <div className={styles.metrics}>
              {summary.outlets.length > 0 ? (
                <>
                  <strong>Outlet flow</strong>
                  {summary.outlets.map((o) => (
                    <span key={o.name}>
                      {o.name} {(100 * o.fraction).toFixed(1)}%
                    </span>
                  ))}
                </>
              ) : (
                summary.peaks.map(({ name, max }) => (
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
                ))
              )}
            </div>
          )}
          {details?.limits && !details.incomplete && <p>{details.limits}</p>}
          {directory && saved.length > 0 ? (
            <small>{directory}</small>
          ) : (
            <strong>Chat files</strong>
          )}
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
          {Array.from(pending, ([name, { ref, status }]) => {
            const missing = !ref || !onFetchAttachment
            return (
              <button
                type="button"
                disabled={missing || status === 'loading'}
                key={name}
                onClick={() => ref && onFetchAttachment?.(ref)}
              >
                {name} ·{' '}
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
        </div>
      )}
    </section>
  )
}
