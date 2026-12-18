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
import type { RunHistory } from '@src/lib/analysis/runs'
import type { Services } from '@src/lib/analysis/AnalysisArea'
import {
  type ProjectReport,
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
import type { MeshControls } from '@src/lib/analysis/mesh'
import styles from './Analysis.module.css'

const MeshViewer = lazy(() => import('@src/lib/analysis/MeshViewer'))

export type ReportView = '3D' | 'Solver plots' | 'Full report'

type Props = Services &
  MeshControls & {
    preferredView: ReportView
    onViewChange: (view: ReportView) => void
    opening: OpenProjectSession
    report: ProjectReport
    actor?: ZookeeperManagerActor
    history: RunHistory
    brief?: string
  }

const isPng = (data: Uint8Array | number[]) =>
  [137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => data[i] === byte)

export function Report({
  preferredView,
  onViewChange,
  settings,
  onSettingsChange,
  opening,
  report,
  actor,
  history,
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
      editors.openingFor(editor) === opening &&
      editor.src.value === report.report.path
  )?.contents.value
  const [stored, setStored] = useState<string | Error>()
  const [revision, retry] = useState(0)
  const content = useRef<HTMLDivElement>(null)
  const [exporting, setExporting] = useState(false)
  const images = useRef(new Map<string, Blob>())
  const saveState = history.plotSave(report.id)
  const { saving, error } = saveState.value
  const exchanges = useSelector(
    actor,
    (state) => state?.context.conversation?.exchanges
  )
  const fetches = useSelector(
    actor,
    (state) => state?.context.attachmentFetches
  )
  const { plots: deliveries, meshes } = useMemo(
    () => deliveredResults(report.job, exchanges ?? [], fetches ?? {}, brief),
    [exchanges, fetches, report.job, brief]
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
    void report
      .read()
      .then((text) => {
        if (!cancelled) setStored(text)
      })
      .catch(() => {
        if (!cancelled)
          setStored(new Error('Could not read the analysis report.'))
      })
    return () => {
      cancelled = true
    }
  }, [operations, report, revision, buffer])

  async function save(files = unsaved) {
    if (!operations || !projects || saveState.peek().saving) return
    const current = () =>
      !history.lifetime.aborted &&
      projects.currentSession.peek() === opening &&
      opening.project.peek().metadata.readWriteAccess
    if (!current()) return
    saveState.value = { saving: true }
    let failure: string | undefined
    try {
      for (const file of files) {
        const path = fsZds.join(root, folder, file.name)
        if (!current()) return
        history.attempted.add(folder + file.name)
        await assertProjectPathWithoutSymlinks(operations, root, path)
        if (!current()) {
          history.attempted.delete(folder + file.name)
          return
        }
        await operations.createFile(path, Uint8Array.from(file.data))
        if (history.lifetime.aborted) return
        const problem = projects.applyFileMutation(opening, {
          type: 'created',
          path,
        })
        if (problem) {
          failure = problem.message
          return
        }
      }
    } catch (cause) {
      failure =
        cause instanceof Error ? cause.message : 'Could not save the plots.'
    } finally {
      saveState.value = { saving: false, error: failure }
    }
  }

  // Save new replies once. Opening historical reports never writes to the project.
  // Leave failed or replayed attachments available for an explicit retry.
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
      saveState.peek().saving ||
      history.lifetime.aborted ||
      !operations ||
      !projects ||
      !project.metadata.readWriteAccess
    )
      return
    const fresh = unsaved.filter(
      (file) =>
        deliveries.get(file.name)?.requested &&
        !history.attempted.has(folder + file.name)
    )
    if (fresh.length) void save(fresh)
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
  const views: ReportView[] = []
  if (meshes.size) views.push('3D')
  if (plots.length) views.push('Solver plots')
  views.push('Full report')
  const view = views.includes(preferredView) ? preferredView : views[0]
  const fullReport = view === 'Full report'

  function chooseView(next: ReportView) {
    if (content.current && view !== next) content.current.scrollTop = 0
    onViewChange(next)
  }

  const exportPdf = async () => {
    if (!operations || exporting) return
    const snapshots = []
    for (const { name, caption } of plots) {
      const blob = images.current.get(name)
      if (!blob) {
        chooseView('Solver plots')
        toast.error(
          fullReport
            ? 'Load the missing plot, then return to Full report to export the full PDF.'
            : 'Load the missing plot before exporting the PDF.'
        )
        return
      }
      snapshots.push({ caption, blob })
    }
    setExporting(true)
    const toastId = toast.loading('Exporting PDF...')
    try {
      const { analysisPdf } = await import('@src/lib/analysis/pdf')
      const file = await analysisPdf({
        id: report.job,
        summary,
        plots: snapshots,
        details: fullReport ? text : undefined,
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
        saveWithDownloadLink(pdf, file.name, toastId, {
          message:
            'PDF ready. Check your browser’s downloads for “' +
            file.name +
            '”.',
          duration: 6000,
        })
      }
    } catch (cause) {
      console.error('Analysis PDF export failed', cause)
      toast.error('Could not export the analysis PDF.', { id: toastId })
    } finally {
      setExporting(false)
    }
  }
  return (
    <article
      aria-label="Analysis results"
      className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col"
    >
      {views.length > 1 && (
        <fieldset className={styles.views} aria-label="Analysis view">
          {views.map((item) => (
            <button
              type="button"
              key={item}
              aria-pressed={view === item}
              onClick={() => chooseView(item)}
            >
              {item}
            </button>
          ))}
        </fieldset>
      )}
      <div className={styles.report} ref={content}>
        {fullReport ? (
          <MarkdownText
            as="div"
            text={text}
            className={styles.document}
            allowImages={false}
          />
        ) : (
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
        {/* Keep the camera state and PDF image sources when switching views. */}
        {meshes.size > 0 && (
          <div className={styles.visual} hidden={view !== '3D'}>
            <Suspense fallback={<p role="status">Opening 3D results…</p>}>
              <MeshViewer
                files={meshes}
                settings={settings}
                onSettingsChange={onSettingsChange}
                actor={actor}
                opening={opening}
                operations={operations}
                job={report.job}
                title={summary.title}
                subtitle={summary.subtitle}
              />
            </Suspense>
          </div>
        )}
        {plots.length > 0 && (
          <div className={styles.visual} hidden={view !== 'Solver plots'}>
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
          </div>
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
            : fullReport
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
