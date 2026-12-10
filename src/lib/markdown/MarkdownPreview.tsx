import { useSignals } from '@preact/signals-react/runtime'
import type { Executor } from '@src/lib/executors/registry/contract'
import { MarkdownDocument } from '@src/lib/markdown/MarkdownDocument'
import { markdownExecutorCapability } from '@src/lib/markdown/executor'

/** Displays the executor's rendered output; parsing and editor ownership stay outside the view. */
export function MarkdownPreview({ executor }: { executor: Executor }) {
  useSignals()
  const output = executor.output.value
  const error = output.errors[markdownExecutorCapability.id]
  const html = output.get(markdownExecutorCapability)?.html
  const running = output.running && html === undefined && error === undefined

  return (
    <article
      aria-label="Markdown preview"
      aria-busy={running}
      className="min-h-0 min-w-0 flex-1 overflow-auto p-6 max-w-5xl mx-auto"
    >
      {running ? (
        <p role="status">Rendering Markdown...</p>
      ) : error ? (
        <p role="alert">{error.message}</p>
      ) : (
        <MarkdownDocument html={html ?? ''} />
      )}
    </article>
  )
}
