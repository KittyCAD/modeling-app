import { effect } from '@preact/signals-core'
import * as Effect from 'effect/Effect'
import * as ExecutionStrategy from 'effect/ExecutionStrategy'
import * as Exit from 'effect/Exit'
import * as Scope from 'effect/Scope'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { defineExecutorCapability } from '@src/lib/executors/registry/contract'
import { isErr, reportRejection } from '@src/lib/trap'

export type PdfResult = { document: PDFDocumentProxy }

export const pdfExecutorCapability = defineExecutorCapability({
  id: 'pdf.preview',
  matches: ({ mediaType, representation }) =>
    mediaType === 'application/pdf' && representation === 'binary',
  revision: ({ editor }) => editor.binary?.value,
  async execute(
    _contents,
    { editor, executor, signal }
  ): Promise<PdfResult | Error> {
    const bytes = editor.binary?.peek()
    if (!bytes) return new Error('Open a PDF file to preview it.')
    const result = executor.result(pdfExecutorCapability)
    const previous = result.peek()
    // A rename changes the execution input but leaves the PDF intact.
    if (
      previous.input?.revision === bytes &&
      previous.data &&
      !previous.data.document.loadingTask.destroyed
    )
      return previous.data

    const { loadPdf } = await import('@src/lib/pdf/load')
    if (signal.aborted || editor.binary?.peek() !== bytes)
      return new Error('PDF load cancelled.')
    const task = loadPdf(bytes)
    const lifetime = Effect.runSync(
      Scope.fork(executor.scope, ExecutionStrategy.sequential)
    )
    const close = () => Effect.runSync(Scope.close(lifetime, Exit.void))
    const cancelled = Promise.withResolvers<Error>()
    signal.addEventListener('abort', close, { once: true })
    const stop = effect(() => {
      const state = result.value
      // Automatic execution waits for pending work, even when newer bytes arrive.
      if (
        state.requested?.revision !== bytes ||
        (state.running && editor.binary?.value !== bytes)
      )
        close()
    })
    Effect.runSync(
      Scope.addFinalizer(
        lifetime,
        Effect.sync(() => {
          stop()
          signal.removeEventListener('abort', close)
          cancelled.resolve(new Error('PDF load cancelled.'))
          task.destroy().catch(reportRejection)
        })
      )
    )
    try {
      return await Promise.race([
        task.promise.then((document) => ({ document })),
        cancelled.promise,
      ])
    } catch (error) {
      close()
      return isErr(error) ? error : new Error(String(error))
    }
  },
})
