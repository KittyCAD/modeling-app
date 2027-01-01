import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { PdfBinaryDataFactory } from '@src/lib/pdf/assets'

GlobalWorkerOptions.workerSrc = workerUrl

export function loadPdf(bytes: Uint8Array) {
  return getDocument({
    // PDF.js transfers its input buffer to a worker; the Editor keeps the original.
    data: bytes.slice(),
    BinaryDataFactory: PdfBinaryDataFactory,
    useWorkerFetch: false,
    useSystemFonts: false,
  })
}
