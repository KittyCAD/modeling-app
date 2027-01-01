import type { AutoUpdateDownloadProgress } from '@src/lib/autoUpdate'

const getDisplayPercent = (progress: number) => {
  if (progress >= 100) return 100
  return Math.max(0, Math.min(99, Math.round(progress)))
}

const bytesToMegabytes = (bytes: number) => {
  return bytes / (1024 * 1024)
}

export function AutoUpdateDownloadStatus({
  progress,
  showProgressBar = true,
}: {
  progress: AutoUpdateDownloadProgress
  showProgressBar?: boolean
}) {
  const percent = getDisplayPercent(progress.percent)
  const transferredMb = bytesToMegabytes(progress.transferred).toFixed(1)
  const totalMb = bytesToMegabytes(progress.total).toFixed(1)

  return (
    <div
      className="relative flex items-center gap-1 px-2 py-1 text-xs text-chalkboard-80 dark:text-chalkboard-30 whitespace-nowrap"
      data-testid="auto-update-download-status"
      title={`Downloading update: ${transferredMb} MB / ${totalMb} MB`}
    >
      {showProgressBar && (
        <div className="absolute inset-x-0 top-0 h-[2px] bg-chalkboard-30 dark:bg-chalkboard-80">
          <div
            className="h-full bg-primary"
            data-testid="auto-update-download-progress-bar"
            style={{ width: `${percent}%` }}
          />
        </div>
      )}
      <svg
        aria-label="loading"
        viewBox="0 0 20 20"
        className="size-5 shrink-0 animate-spin text-primary"
      >
        <circle
          cx="10"
          cy="10"
          r="6.25"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.25"
          strokeLinecap="round"
          pathLength="100"
          strokeDasharray="75 25"
        />
      </svg>
      <span>{`Update ${percent}%`}</span>
    </div>
  )
}
