import { useContext } from 'react'
import { AreaPresentationContext } from '@src/lib/workspaces/AreaPresentationContext'
import { getActionButtonClasses } from '@src/components/actionButtonStyles'
import { areaNotice } from '@src/lib/workspaces/areaNotice'

export function ParseFailureNotice({
  hasReference,
  message: parseMessage,
  showError,
  quickFix,
}: {
  hasReference: boolean
  message?: string
  showError?: () => void
  quickFix?: { name: string; run: () => void }
}) {
  // Workspace headers handle navigation. Keep the parser's direct edit available.
  if (useContext(AreaPresentationContext).hasProblemIndicator) {
    return quickFix ? (
      <button
        type="button"
        className={getActionButtonClasses({
          variant: 'secondary',
          size: 'sm',
          className: 'mb-2 self-start',
        })}
        onClick={quickFix.run}
      >
        {quickFix.name}
      </button>
    ) : null
  }
  return (
    <div
      className={`${areaNotice.blockingError} flex flex-col gap-2 flex-none mb-2`}
    >
      <p className="text-sm font-medium text-default">
        KCL parse errors are blocking the current feature tree.
      </p>
      <p className="whitespace-pre-wrap break-words text-xs">
        {parseMessage || 'Fix the parse error to rebuild the feature tree.'}
      </p>
      <p className="text-xs">
        {hasReference
          ? 'Showing the last successful feature tree as a read-only reference. It may not match the current code.'
          : 'No successful feature tree is available yet for this file.'}
      </p>
      <div className="flex flex-wrap gap-2">
        <button onClick={showError} disabled={!showError}>
          View error
        </button>
        {quickFix && <button onClick={quickFix.run}>{quickFix.name}</button>}
      </div>
    </div>
  )
}
