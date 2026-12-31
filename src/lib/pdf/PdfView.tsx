import type { ReadonlySignal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import { useEffect, useRef, useState } from 'react'
import { getActionButtonClasses } from '@src/components/actionButtonStyles'
import { CustomIcon } from '@src/components/CustomIcon'
import type { EditorAreaProps } from '@src/lib/editors/registry/contract'
import type { ExecutionResult } from '@src/lib/executors/registry/contract'
import fsZds from '@src/lib/fs-zds'
import type { PdfResult } from '@src/lib/pdf/executor'
import { isErr, reportRejection } from '@src/lib/trap'
import styles from './PdfView.module.css'

const navigationButton = getActionButtonClasses({
  variant: 'secondary',
  size: 'sm',
})

type PdfExecution =
  | { result: ReadonlySignal<ExecutionResult<PdfResult>> }
  | Error
type PdfContext = {
  mount: () => { execution: PdfExecution; release: () => void }
}

export default function PdfView({
  editor,
  context,
}: EditorAreaProps<PdfContext>) {
  useSignals()
  const [execution, setExecution] = useState<PdfExecution>()
  useEffect(() => {
    const lease = context.mount()
    setExecution(lease.execution)
    return lease.release
  }, [context])
  if (isErr(execution)) return <p role="alert">{execution.message}</p>
  const bytes = editor.binary?.value
  const src = editor.src.value
  if (!bytes || !src)
    return <p className="p-4 text-sm">Open a PDF file to preview it.</p>
  const result = execution?.result.value
  const current =
    result?.input?.revision === bytes && result.requested?.revision === bytes
      ? result
      : undefined
  const pdf = current?.data?.document
  return (
    <PdfDocument
      key={pdf?.loadingTask.docId}
      pdf={pdf}
      error={current?.error}
      name={fsZds.basename(src)}
    />
  )
}

function PdfDocument({
  pdf,
  error,
  name,
}: {
  pdf?: PDFDocumentProxy
  error?: Error
  name: string
}) {
  const [page, setPage] = useState(1)
  const [zoom, setZoom] = useState<number | 'fit'>('fit')
  const viewport = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)

  useEffect(() => {
    const element = viewport.current
    if (!element) return
    const resize = () => setWidth(element.clientWidth)
    const observer = new ResizeObserver(resize)
    observer.observe(element)
    resize()
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (viewport.current) {
      viewport.current.scrollTop = 0
      viewport.current.scrollLeft = 0
    }
  }, [page])

  return (
    <div
      className="flex h-full min-w-0 flex-1 flex-col text-1"
      aria-label={name}
    >
      {pdf && (
        <div
          className={styles.navigation}
          role="group"
          aria-label="PDF navigation"
        >
          <button
            className={navigationButton}
            type="button"
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
          >
            <CustomIcon name="arrowLeft" aria-hidden />
            <span className={styles.label}>Previous page</span>
          </button>
          <span role="status">
            Page {page} of {pdf.numPages}
          </span>
          <button
            className={navigationButton}
            type="button"
            disabled={page >= pdf.numPages}
            onClick={() => setPage(page + 1)}
          >
            <span className={styles.label}>Next page</span>
            <CustomIcon name="arrowRight" aria-hidden />
          </button>
          <label>
            <span className={styles.label}>Zoom </span>
            <select
              className="rounded border b-4 bg-2 p-1"
              value={zoom}
              onChange={(event) =>
                setZoom(
                  event.target.value === 'fit'
                    ? 'fit'
                    : Number(event.target.value)
                )
              }
            >
              <option value="fit">Fit width</option>
              {[0.5, 1, 1.5, 2, 3, 4].map((scale) => (
                <option key={scale} value={scale}>
                  {scale * 100}%
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      <div
        ref={viewport}
        className="min-h-0 flex-1 overflow-auto p-4 [scrollbar-gutter:stable]"
      >
        {error ? (
          <p role="alert">
            {error.name === 'PasswordException'
              ? 'This PDF is password-protected. Open an unprotected copy to preview it.'
              : `Unable to display ${name} as a PDF.`}
          </p>
        ) : pdf ? (
          <PdfPage
            pdf={pdf}
            page={page}
            zoom={zoom}
            width={zoom === 'fit' ? width : 0}
          />
        ) : (
          <p role="status">Loading PDF...</p>
        )}
      </div>
    </div>
  )
}

function PdfPage({
  pdf,
  page,
  zoom,
  width,
}: {
  pdf: PDFDocumentProxy
  page: number
  zoom: number | 'fit'
  width: number
}) {
  const host = useRef<HTMLDivElement>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  useEffect(() => {
    const element = host.current
    if (!element || (zoom === 'fit' && !width)) return
    let cancelled = false
    let task: RenderTask | undefined
    element.replaceChildren()
    setStatus('loading')
    ;(async () => {
      const documentPage = await pdf.getPage(page)
      try {
        if (cancelled) return
        const natural = documentPage.getViewport({ scale: 1 })
        const scale =
          zoom === 'fit' ? Math.max(1, width - 32) / natural.width : zoom
        const viewport = documentPage.getViewport({ scale })
        const outputScale = Math.min(
          window.devicePixelRatio || 1,
          Math.sqrt(16_777_216 / (viewport.width * viewport.height)),
          16_384 / Math.max(viewport.width, viewport.height)
        )
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.floor(viewport.width * outputScale))
        canvas.height = Math.max(1, Math.floor(viewport.height * outputScale))
        canvas.style.width = `${viewport.width}px`
        canvas.style.height = `${viewport.height}px`
        task = documentPage.render({
          canvas,
          viewport,
          transform: [outputScale, 0, 0, outputScale, 0, 0],
        })
        await task.promise
        if (cancelled) return
        element.replaceChildren(canvas)
        setStatus('ready')
      } finally {
        documentPage.cleanup()
      }
    })().catch((error: unknown) => {
      if (cancelled) return
      reportRejection(error)
      setStatus('error')
    })
    return () => {
      cancelled = true
      task?.cancel()
      element.replaceChildren()
    }
  }, [pdf, page, zoom, width])
  return (
    <>
      {status === 'loading' && <p role="status">Loading page...</p>}
      {status === 'error' && <p role="alert">Unable to display page {page}.</p>}
      <div
        ref={host}
        role="img"
        aria-label={`PDF page ${page}`}
        aria-busy={status === 'loading'}
      />
    </>
  )
}
