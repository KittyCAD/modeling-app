import { useSignals } from '@preact/signals-react/runtime'
import { useSelector } from '@xstate/react'
import {
  lazy,
  Suspense,
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import toast from 'react-hot-toast'
import { CustomIcon } from '@src/components/CustomIcon'
import { saveWithDownloadLink } from '@src/lib/browserSaveFile'
import { exportSave } from '@src/lib/exportSave'
import { plotLabel, reportSummary } from '@src/lib/analysis/summary'
import { MarkdownText } from '@src/components/MarkdownText'
import type { Services } from '@src/lib/analysis/AnalysisArea'
import {
  type AnalysisReport,
  deliveredResults,
  reportPlots,
} from '@src/lib/analysis/reports'
import { assertProjectPathWithoutSymlinks } from '@src/lib/fileSystem/projectPath'
import fsZds from '@src/lib/fs-zds'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import {
  type ZookeeperManagerActor,
  ZookeeperManagerTransitions,
} from '@src/lib/zookeeper/zookeeperManagerMachine'
import styles from './Analysis.module.css'

const MeshViewer = lazy(() => import('@src/lib/analysis/MeshViewer'))

type Props = Services & {
  opening: OpenProjectSession
  report: AnalysisReport
  actor?: ZookeeperManagerActor
  brief?: string
}

const isPng = (data: Uint8Array | number[]) =>
  [137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => data[i] === byte)

export function Report({
  opening,
  report,
  actor,
  brief,
  operations,
  projects,
  editors,
}: Props) {
  useSignals()
  const project = opening.project.value
  const root = project.contents.path
  const folder = 'analysis/' + report.id + '/'
  const buffer = editors?.editors.value.find(
    (editor) =>
      editor.opening === opening && editor.src.value === report.report.path
  )?.contents.value
  const [stored, setStored] = useState<string | Error>()
  const [revision, retry] = useState(0)
  const [expanded, setExpanded] = useState(false)
  const [exporting, setExporting] = useState(false)
  const images = useRef(new Map<string, Blob>())
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const exchanges = useSelector(
    actor,
    (state) => state?.context.conversation?.exchanges
  )
  const fetches = useSelector(
    actor,
    (state) => state?.context.attachmentFetches
  )
  const { plots: deliveries, meshes } = useMemo(
    () => deliveredResults(report.id, exchanges ?? [], fetches ?? {}, brief),
    [exchanges, fetches, report.id, brief]
  )
  const unsaved = Array.from(deliveries.values())
    .map((item) => item.file)
    .filter(
      (file) =>
        isPng(file.data) &&
        !report.plots.some((plot) => plot.name === file.name)
    )
  useEffect(() => {
    if (!operations || buffer !== undefined) return
    let cancelled = false
    async function read() {
      if (!operations) return
      await assertProjectPathWithoutSymlinks(
        operations,
        root,
        report.report.path
      )
      const text = await opening.files.read(folder + 'report.md')
      if (!cancelled) setStored(text)
    }
    void read().catch(() => {
      if (!cancelled)
        setStored(new Error('Could not read the analysis report.'))
    })
    return () => {
      cancelled = true
    }
  }, [operations, opening, report.report, root, folder, revision, buffer])

  async function save(files = unsaved) {
    if (!operations || !projects || saving) return
    setSaving(true)
    setError('')
    try {
      for (const file of files) {
        const path = fsZds.join(root, folder, file.name)
        await assertProjectPathWithoutSymlinks(operations, root, path)
        if (
          opening.signal.aborted ||
          projects.currentSession.peek() !== opening ||
          !opening.project.peek().metadata.readWriteAccess
        )
          return
        await operations.createFile(path, Uint8Array.from(file.data))
        const problem = projects.applyFileMutation(opening, {
          type: 'created',
          path,
        })
        if (problem) {
          setError(problem.message)
          return
        }
      }
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Could not save the plots.'
      )
    } finally {
      setSaving(false)
    }
  }

  // Save new replies once. Opening historical reports never writes to the project.
  // Leave failed or replayed attachments available for an explicit retry.
  const attempted = useRef(new Set<string>())
  const text = buffer ?? stored
  const summary = useMemo(
    () =>
      typeof text === 'string' && text.trim() ? reportSummary(text) : undefined,
    [text]
  )
  useEffect(() => {
    if (
      !brief ||
      typeof text !== 'string' ||
      !text.trim() ||
      saving ||
      !operations ||
      !projects ||
      !project.metadata.readWriteAccess
    )
      return
    const fresh = unsaved.filter(
      (file) =>
        deliveries.get(file.name)?.requested &&
        !attempted.current.has(file.name)
    )
    if (fresh.length) {
      for (const file of fresh) attempted.current.add(file.name)
      void save(fresh)
    }
  })
  if (text instanceof Error)
    return (
      <p role="alert" className="p-3">
        {text.message}{' '}
        <button type="button" onClick={() => retry(revision + 1)}>
          Retry
        </button>
      </p>
    )
  if (text === undefined || !summary)
    return (
      <p role="status" className="p-3">
        Reading report…
      </p>
    )
  const saved = new Set(report.plots.map((entry) => entry.name))
  const plots = reportPlots(text, [...saved, ...deliveries.keys()])
  const compact =
    meshes.size > 0 ||
    plots.length > 0 ||
    summary.metrics.length > 0 ||
    summary.takeaway
  const includeDetails = expanded || !compact
  const exportPdf = async () => {
    if (!operations || exporting) return
    const snapshots = []
    for (const { name, caption } of plots) {
      const blob = images.current.get(name)
      if (!blob) {
        toast.error('Load all plots before exporting the PDF.')
        return
      }
      snapshots.push({ caption, blob })
    }
    setExporting(true)
    const toastId = toast.loading('Exporting PDF...')
    try {
      const { analysisPdf } = await import('@src/lib/analysis/pdf')
      const file = await analysisPdf({
        id: report.id,
        summary,
        plots: snapshots,
        details: includeDetails ? text : undefined,
      })
      if (opening.signal.aborted) {
        toast.dismiss(toastId)
        return
      }
      if (window.electron) {
        await exportSave({
          fileOperations: operations,
          files: [file],
          fileName: file.name,
          toastId,
        })
      } else {
        const pdf = new Blob([file.contents], { type: 'application/pdf' })
        saveWithDownloadLink(pdf, file.name, toastId)
      }
    } catch (cause) {
      console.error('Analysis PDF export failed', cause)
      toast.error('Could not export the analysis PDF.', { id: toastId })
    } finally {
      setExporting(false)
    }
  }
  const PlotGroup = meshes.size > 0 ? 'details' : 'div'
  const fullReport = (
    <MarkdownText
      as="div"
      text={text}
      className={styles.document}
      allowImages={false}
    />
  )
  return (
    <article
      aria-label="Analysis results"
      className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col"
    >
      <div className={styles.report}>
        {compact && (
          <>
            {summary.title && (
              <header>
                <h2 className="m-0 text-base font-semibold leading-tight">
                  {summary.title}
                </h2>
                {summary.subtitle && (
                  <p className="m-0 mt-0.5 text-xs text-2">
                    {summary.subtitle}
                  </p>
                )}
              </header>
            )}
            {summary.metrics.length > 0 && (
              <dl className={styles.metrics}>
                {summary.metrics.map(({ label, value }) => (
                  <div key={label + value}>
                    <dt className="text-xs leading-tight text-2">{label}</dt>
                    <dd className="m-0 text-base font-semibold tabular-nums">
                      {value}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
            {summary.takeaway && (
              <p className="m-0 leading-snug">{summary.takeaway}</p>
            )}
            {summary.limit && <p className={styles.limit}>{summary.limit}</p>}
          </>
        )}
        {meshes.size > 0 && (
          <Suspense fallback={<p role="status">Opening 3D results…</p>}>
            <MeshViewer
              files={meshes}
              actor={actor}
              opening={opening}
              operations={operations}
              job={report.id}
              title={summary.title}
              subtitle={summary.subtitle}
            />
          </Suspense>
        )}
        {unsaved.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded bg-2 p-2 text-xs">
            <span>
              {unsaved.length === 1
                ? '1 plot in chat'
                : unsaved.length + ' plots in chat'}
            </span>
            {project.metadata.readWriteAccess && operations && projects && (
              <button
                type="button"
                className="rounded border b-4 bg-default px-2 py-1 text-default hover:bg-3"
                disabled={saving}
                onClick={() => void save()}
              >
                {saving ? 'Saving…' : 'Save plots to project'}
              </button>
            )}
          </div>
        )}
        {error && <p role="alert">{error}</p>}
        {plots.length > 0 && (
          <PlotGroup className={meshes.size ? styles.details : undefined}>
            {meshes.size > 0 && <summary>Solver plots</summary>}
            <div className={styles.plots}>
              {plots.map((block) => {
                const delivery = deliveries.get(block.name)
                const ref = delivery?.file.attachment_ref
                const loading = delivery?.fetch?.status === 'loading'
                const local = saved.has(block.name)
                return (
                  <figure
                    key={block.name}
                    className="m-0 flex min-w-0 flex-col gap-1"
                  >
                    {local || delivery?.file.data.length ? (
                      <Plot
                        images={images}
                        name={block.name}
                        caption={block.caption}
                        opening={opening}
                        operations={operations}
                        data={local ? undefined : delivery?.file.data}
                        folder={folder}
                      />
                    ) : ref && actor ? (
                      <button
                        type="button"
                        disabled={loading}
                        onClick={() =>
                          actor.send({
                            type: ZookeeperManagerTransitions.AttachmentFetch,
                            attachmentRef: ref,
                          })
                        }
                      >
                        {loading
                          ? 'Loading plot…'
                          : delivery?.fetch?.status === 'error'
                            ? 'Retry loading plot'
                            : 'Load plot from chat'}
                      </button>
                    ) : (
                      <p className="rounded bg-2 p-2 text-xs">
                        Waiting for {block.name}. Open the Zookeeper chat for
                        this run to load the plot.
                      </p>
                    )}
                    <figcaption
                      className="text-xs text-2"
                      title={block.caption}
                    >
                      {plotLabel(block.caption)}
                    </figcaption>
                  </figure>
                )
              })}
            </div>
          </PlotGroup>
        )}
        {compact ? (
          <details
            className={styles.details}
            onToggle={(event) => setExpanded(event.currentTarget.open)}
          >
            <summary>Full report</summary>
            {expanded && fullReport}
          </details>
        ) : (
          fullReport
        )}
      </div>
      {operations && (
        <button
          type="button"
          className="mx-2 mb-2 mt-1 flex shrink-0 items-center justify-center gap-1.5 rounded border b-4 bg-2 px-2 py-1.5 text-xs font-medium text-default hover:bg-3 disabled:opacity-60"
          disabled={exporting}
          aria-busy={exporting}
          onClick={() => void exportPdf()}
        >
          <CustomIcon name="download" className="h-4 w-4" aria-hidden />
          {exporting
            ? 'Exporting...'
            : expanded
              ? 'Export full PDF'
              : 'Export PDF'}
        </button>
      )}
    </article>
  )
}

function Plot({
  images,
  name,
  caption,
  opening,
  operations,
  folder,
  data,
}: Pick<Props, 'opening' | 'operations'> & {
  name: string
  caption: string
  folder: string
  data?: number[]
  images: RefObject<Map<string, Blob>>
}) {
  const [url, setUrl] = useState<string>()
  const [failed, setFailed] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    let cancelled = false
    const files = images.current
    let source: string | undefined
    async function load() {
      const root = opening.project.peek().contents.path
      if (!data && operations)
        await assertProjectPathWithoutSymlinks(
          operations,
          root,
          fsZds.join(root, folder, name)
        )
      if (!data && !operations) return
      const bytes = data ?? (await opening.files.readBytes(folder + name))
      if (cancelled || opening.signal.aborted) return
      if (!isPng(bytes)) {
        setFailed(true)
        return
      }
      const blob = new Blob([Uint8Array.from(bytes)], { type: 'image/png' })
      source = URL.createObjectURL(blob)
      files.set(name, blob)
      setFailed(false)
      setUrl(source)
    }
    void load().catch(() => {
      if (!cancelled) setFailed(true)
    })
    return () => {
      cancelled = true
      files.delete(name)
      if (source) URL.revokeObjectURL(source)
    }
  }, [data, folder, images, name, opening, operations])
  if (failed) return <p role="alert">Could not display {name}.</p>
  if (!url) return <p role="status">Loading plot…</p>
  return (
    <>
      <button
        type="button"
        className="m-0 cursor-zoom-in border-0 bg-transparent p-0"
        aria-label={'Enlarge ' + caption}
        onClick={() => dialog.current?.showModal()}
      >
        <img
          alt={caption}
          className="w-full rounded"
          src={url}
          onError={() => {
            images.current.delete(name)
            setFailed(true)
          }}
        />
      </button>
      <dialog
        aria-label={caption}
        className="m-auto rounded-lg bg-default p-3 text-default backdrop:bg-black/60"
        ref={dialog}
      >
        <img
          alt={caption}
          src={url}
          className="max-h-[80vh] max-w-[90vw] object-contain"
        />
        <div className="mt-2 flex items-center justify-between gap-2">
          {caption}
          <button type="button" onClick={() => dialog.current?.close()}>
            Close
          </button>
        </div>
      </dialog>
    </>
  )
}
