import type { PDFDocumentProxy, PDFPageProxy, PageViewport } from 'pdfjs-dist'
import { reportRejection } from '@src/lib/trap'
import styles from './PdfView.module.css'

export type PageRequest = {
  pdf: PDFDocumentProxy
  page: number
  zoom: number | 'fit'
  width: number
}

export async function renderPage(
  { pdf, page, zoom, width }: PageRequest,
  host: HTMLElement,
  signal: AbortSignal
) {
  const documentPage = await pdf.getPage(page)
  try {
    if (signal.aborted) return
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
    const task = documentPage.render({
      canvas,
      viewport,
      transform: [outputScale, 0, 0, outputScale, 0, 0],
    })
    signal.addEventListener('abort', () => task.cancel(), { once: true })
    await task.promise
    if (signal.aborted) return
    host.replaceChildren(canvas)
    // The canvas remains usable even if the file's text cannot be extracted.
    renderText(documentPage, viewport, host, signal).catch((error: unknown) => {
      if (!signal.aborted) reportRejection(error)
    })
  } finally {
    documentPage.cleanup()
  }
}

async function renderText(
  page: PDFPageProxy,
  viewport: PageViewport,
  host: HTMLElement,
  signal: AbortSignal
) {
  const { TextLayer } = await import('pdfjs-dist')
  if (signal.aborted) return
  const container = document.createElement('div')
  container.className = styles.textLayer
  container.style.setProperty(
    '--total-scale-factor',
    String(viewport.scale * viewport.userUnit)
  )
  const layer = new TextLayer({
    container,
    viewport,
    textContentSource: page.streamTextContent(),
  })
  signal.addEventListener('abort', () => layer.cancel(), { once: true })
  await layer.render()
  if (!signal.aborted) host.append(container)
}
