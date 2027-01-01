import { SaveFeedback } from '@src/lib/save/SaveFeedback'
import { CustomIcon } from '@src/components/CustomIcon'
import type { CloudSaveState } from '@src/lib/cloudProjects/runtime'

/** Connectivity and persistence status belong to the project, across all editor modes. */
export function CloudProjectStatus({
  status,
  onRetry,
  offline,
  className,
}: {
  status: CloudSaveState['state'] | 'dirty' | undefined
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
  return (
    <div className="flex h-7 w-36 shrink-0 justify-end">
      <SaveFeedback status={status} onRetry={onRetry} className={className} />
    </div>
  )
}
