import { signal, type Signal, type ReadonlySignal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { useEffect, useRef, useState } from 'react'
import { getActionButtonClasses } from '@src/components/actionButtonStyles'
import { CustomIcon } from '@src/components/CustomIcon'
import Loading from '@src/components/Loading'
import type { EditorAreaProps } from '@src/lib/editors/registry/contract'
import type { ExecutionResult } from '@src/lib/executors/registry/contract'
import fsZds from '@src/lib/fs-zds'
import type { PdfResult } from '@src/lib/pdf/executor'
import type { PdfNavigation } from '@src/lib/pdf/registry/pageCommands'
import { renderPage, type PageRequest } from '@src/lib/pdf/renderPage'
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
  focused: Signal<PdfNavigation | undefined>
  mount: () => { execution: PdfExecution; release: () => void }
}

const messageClasses =
  'flex h-full w-full items-center justify-center p-4 text-center text-sm text-2'

export function PdfEmpty() {
  return (
    <p className={messageClasses}>
      Open a PDF in Project Files to preview it here.
    </p>
  )
}

function PdfLoading({ children }: { children: string }) {
  return (
    <div role="status" className={messageClasses}>
      <Loading isDummy>{children}</Loading>
    </div>
  )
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
  if (isErr(execution))
    return (
      <p className={messageClasses} role="alert">
        {execution.message}
      </p>
    )
  const bytes = editor.binary?.value
  const src = editor.src.value
  if (!bytes || !src) return <PdfEmpty />
  const result = execution?.result.value
  const current =
    result?.input?.revision === bytes && result.requested?.revision === bytes
      ? result
      : undefined
  const name = fsZds.basename(src)
  if (current?.error) {
    return (
      <p role="alert" className={messageClasses}>
        {current.error.name === 'PasswordException'
          ? 'This PDF is password-protected. Open an unprotected copy to preview it.'
          : `Unable to display ${name} as a PDF.`}
      </p>
    )
  }
  const pdf = current?.data?.document
  if (!pdf) return <PdfLoading>Loading PDF...</PdfLoading>
  return (
    <PdfDocument
      key={pdf.loadingTask.docId}
      pdf={pdf}
      focused={context.focused}
      name={name}
    />
  )
}

function PdfDocument({
  pdf,
  focused,
  name,
}: {
  pdf: PDFDocumentProxy
  focused: PdfContext['focused']
  name: string
}) {
  useSignals()
  const [navigation] = useState(() => ({
    page: signal(1),
    numPages: pdf.numPages,
  }))
  const page = navigation.page.value
  useEffect(
    () => () => {
      if (focused.peek() === navigation) focused.value = undefined
    },
    [focused, navigation]
  )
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
      onFocus={(event) => {
        if (!(event.target instanceof HTMLSelectElement))
          focused.value = navigation
      }}
      onBlur={() => {
        if (focused.peek() === navigation) focused.value = undefined
      }}
    >
      <div
        className={styles.navigation}
        role="group"
        aria-label="PDF navigation"
      >
        <button
          className={navigationButton}
          type="button"
          disabled={page <= 1}
          onClick={() => {
            navigation.page.value = page - 1
          }}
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
          onClick={() => {
            navigation.page.value = page + 1
          }}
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
      <div
        ref={viewport}
        role="document"
        aria-label={name}
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- The scrollable document needs keyboard focus for page navigation.
        tabIndex={0}
        className="min-h-0 flex-1 overflow-auto p-4 [scrollbar-gutter:stable]"
      >
        <PdfPage
          pdf={pdf}
          page={page}
          zoom={zoom}
          width={zoom === 'fit' ? width : 0}
        />
      </div>
    </div>
  )
}

function PdfPage({ pdf, page, zoom, width }: PageRequest) {
  const host = useRef<HTMLDivElement>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  useEffect(() => {
    const element = host.current
    if (!element || (zoom === 'fit' && !width)) return
    const controller = new AbortController()
    const { signal } = controller
    setStatus('loading')
    renderPage({ pdf, page, zoom, width }, element, signal)
      .then(() => {
        if (!signal.aborted) setStatus('ready')
      })
      .catch((error: unknown) => {
        if (signal.aborted) return
        reportRejection(error)
        setStatus('error')
      })
    return () => {
      controller.abort()
      element.replaceChildren()
    }
  }, [pdf, page, zoom, width])
  return (
    <>
      {status === 'loading' && <PdfLoading>Loading page...</PdfLoading>}
      {status === 'error' && (
        <p className={messageClasses} role="alert">
          Unable to display page {page}.
        </p>
      )}
      <div
        ref={host}
        className="relative w-max"
        role="group"
        aria-label={`PDF page ${page}`}
        aria-busy={status === 'loading'}
      />
    </>
  )
}
