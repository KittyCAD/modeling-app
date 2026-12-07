import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import type { CloudStorageService } from '@src/lib/cloudProjects/service'
import { reportRejection } from '@src/lib/trap'

/** Connectivity and persistence status belong to the project, across all editor modes. */
export function CloudProjectStatus({
  cloud,
  id,
  offline,
  className,
}: {
  cloud: CloudStorageService
  id: string
  offline: boolean
  className: string
}) {
  useSignals()
  const status = cloud.saves.value.get(id)
  if (offline)
    return (
      <span
        role="status"
        className={className}
        title="Cloud editors are read-only until the connection returns."
      >
        <CustomIcon name="networkCrossedOut" className="h-4 w-4" aria-hidden />
        Offline
      </span>
    )
  if (status?.state === 'saving')
    return (
      <span role="status" className={className}>
        Saving…
      </span>
    )
  if (status?.state !== 'failed') return null
  return (
    <div role="status" className={className}>
      <span title="Your edits remain local.">Save failed</span>
      <button
        type="button"
        className="underline"
        onClick={() => {
          void cloud.retry(id).catch(reportRejection)
        }}
      >
        Retry
      </button>
    </div>
  )
}
