import { useSignals } from '@preact/signals-react/runtime'
import { ActionIcon } from '@src/components/ActionIcon'
import type { ExportPhase } from '@src/lib/backgroundExport'
import {
  backgroundExportStatus,
  cancelBackgroundExport,
} from '@src/lib/backgroundExport'

const phaseLabels: Record<ExportPhase, string> = {
  choosing: 'Choose export destination',
  rebuilding: 'Rebuilding model',
  generating: 'Generating export',
  saving: 'Saving file',
}

export function BackgroundExportStatus() {
  useSignals()
  const status = backgroundExportStatus.value
  if (!status) return null

  return (
    <li className="flex items-stretch gap-1 whitespace-nowrap px-2 text-xs">
      <span role="status" className="flex items-center gap-1">
        <ActionIcon
          icon="loading"
          size="sm"
          iconClassName="motion-safe:animate-spin text-primary"
          bgClassName="!bg-transparent"
        />
        {status.canceling ? 'Canceling export' : phaseLabels[status.phase]}
      </span>
      {status.phase !== 'choosing' &&
        status.phase !== 'saving' &&
        !status.canceling && (
          <button
            type="button"
            className="m-0 self-center rounded border-0 px-1 py-0.5 text-xs underline hover:bg-chalkboard-30 dark:hover:bg-chalkboard-80"
            aria-label="Cancel export"
            onClick={cancelBackgroundExport}
          >
            Cancel
          </button>
        )}
    </li>
  )
}
