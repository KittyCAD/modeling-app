import { CustomIcon } from '@src/components/CustomIcon'
import type { CloudSaveState } from '@src/lib/cloudProjects/runtime'

/** Connectivity and persistence status belong to the project, across all editor modes. */
export function CloudProjectStatus({
  status,
  onRetry,
  offline,
  className,
}: {
  status: CloudSaveState['state'] | undefined
  onRetry: () => void
  offline: boolean
  className: string
}) {
  if (offline)
    return (
      <span
        role="status"
        className={className}
        title="Cloud editors are view-only until the connection returns."
      >
        <CustomIcon name="networkCrossedOut" className="h-4 w-4" aria-hidden />
        Offline
      </span>
    )
  const unsaved = (
    <span
      role="img"
      aria-label="Unsaved changes"
      className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-current"
    />
  )
  if (status === 'saving')
    return (
      <span role="status" className={className}>
        {unsaved} Saving…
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
