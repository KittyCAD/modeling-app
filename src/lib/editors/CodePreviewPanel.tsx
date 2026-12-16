import { CodeDiffView } from '@src/components/CodeDiffView'
import { ErrorBanner } from '@src/components/ErrorBanner'
import type { CodePreview } from '@src/lib/editors/codePreview'

export function CodePreviewPanel({
  preview,
  onClose,
}: {
  preview: CodePreview
  onClose: () => void
}) {
  return (
    <section
      data-code-preview=""
      aria-label="Code changes"
      className="flex h-full min-h-0 flex-col gap-2 p-2"
    >
      <button
        type="button"
        className="m-0 self-start rounded-sm border border-3 px-2 py-1 text-xs"
        onClick={onClose}
      >
        Back to code
      </button>
      {preview.status === 'loading' && (
        <p role="status">Preparing preview...</p>
      )}
      {preview.status === 'error' && (
        <ErrorBanner
          title="Unable to preview code changes"
          message={preview.message}
        />
      )}
      {preview.status === 'ready' && (
        <CodeDiffView
          beforeText={preview.beforeText}
          afterText={preview.afterText}
          beforeLabel="Current code"
          afterLabel="Proposed code"
          language="kcl"
          resolvedTheme={preview.theme}
          testId="code-changes-diff"
          unified
        />
      )}
    </section>
  )
}
