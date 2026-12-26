export function SaveFeedback({
  status,
  onRetry,
  className,
}: {
  status: 'dirty' | 'saving' | 'failed' | 'saved' | undefined
  onRetry: () => void
  className: string
}) {
  const unsaved = (
    <span
      role="img"
      aria-label="Unsaved changes"
      className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-current"
    />
  )
  if (status === 'dirty' || status === 'saving')
    return (
      <span role="status" className={className}>
        {unsaved} {status === 'saving' && 'Saving…'}
      </span>
    )
  if (status !== 'failed') return null
  return (
    <div role="status" className={className}>
      {unsaved}
      <span title="Your edits remain local.">Save failed</span>
      <button type="button" className="underline" onClick={onRetry}>
        Retry
      </button>
    </div>
  )
}
