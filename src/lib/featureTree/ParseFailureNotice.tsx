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
  return (
    <div className="text-sm bg-destroy-80 text-chalkboard-10 py-2 px-2 rounded flex flex-col gap-2 flex-none mb-2">
      <p className="font-medium">
        KCL parse errors are blocking the current feature tree.
      </p>
      <p className="whitespace-pre-wrap break-words text-xs">
        {parseMessage || 'Fix the parse error to rebuild the feature tree.'}
      </p>
      <p className="text-xs text-chalkboard-20">
        {hasReference
          ? 'Showing the last successful feature tree as a read-only reference. It may not match the current code.'
          : 'No successful feature tree is available yet for this file.'}
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          onClick={showError}
          disabled={!showError}
          className="bg-chalkboard-10 text-destroy-80 p-1 rounded-sm flex-none hover:bg-chalkboard-10 hover:border-destroy-70 hover:text-destroy-80 border-transparent"
        >
          View error
        </button>
        {quickFix && (
          <button
            onClick={quickFix.run}
            className="bg-destroy-70 text-chalkboard-10 p-1 rounded-sm flex-none hover:bg-destroy-60 border-transparent"
          >
            {quickFix.name}
          </button>
        )}
      </div>
    </div>
  )
}
