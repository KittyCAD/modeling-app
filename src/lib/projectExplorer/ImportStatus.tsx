import { Spinner } from '@src/components/Spinner'
import type { ImportProgress } from '@src/lib/projectExplorer/importDroppedFiles'

const format = new Intl.NumberFormat()

const messages = {
  Scanning: 'Scanning files...',
  Refreshing: 'Refreshing files...',
  Saving: 'Saving to cloud...',
}

export function ImportStatus({ progress }: { progress?: ImportProgress }) {
  // Keep the live region mounted and announce only phase changes.
  return (
    <>
      <span className="sr-only" role="status">
        {progress &&
          ('total' in progress
            ? `${progress.stage} ${format.format(progress.total)} ${progress.total === 1 ? 'file' : 'files'}`
            : messages[progress.stage])}
      </span>
      {progress && (
        <div
          aria-hidden="true"
          className="flex items-center gap-1.5 bg-2 px-2 py-1 text-xs tabular-nums text-2"
        >
          <Spinner className="hidden h-3 w-3 shrink-0 app-motion:block" />
          {'done' in progress
            ? `${progress.stage} ${format.format(progress.done)} / ${format.format(progress.total)}`
            : messages[progress.stage]}
        </div>
      )}
    </>
  )
}
