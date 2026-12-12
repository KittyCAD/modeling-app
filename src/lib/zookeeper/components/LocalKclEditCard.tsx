import type { LocalModelingPanelState } from '@src/lib/zookeeper/localModelingRoute'

export function LocalKclEditCard({
  state,
  onCancel,
}: {
  state: LocalModelingPanelState
  onCancel: () => void
}) {
  return (
    <div
      data-testid="local-kcl-edit"
      className="border-t b-4 bg-2 px-4 py-2 text-sm"
    >
      <p className="text-xs text-3">Local KCL edit</p>
      <p className="truncate">{state.request}</p>
      {state.status === 'loading' ? (
        <div className="flex items-center justify-between gap-2">
          <p role="status">
            {state.progress === undefined
              ? 'Writing KCL...'
              : `Loading model ${state.progress}%`}
          </p>
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
        </div>
      ) : state.result.status === 'generated' ? (
        <>
          <code className="block whitespace-pre-wrap break-all">
            {state.result.append}
          </code>
          {state.application?.status === 'applied' ? (
            <p role="status">
              KCL updated and CAD operation completed. Undo is available.
            </p>
          ) : state.application ? (
            <p role="alert">{state.application.reason}</p>
          ) : null}
        </>
      ) : (
        <p role={state.result.status === 'unavailable' ? 'alert' : 'status'}>
          {state.result.reason}
        </p>
      )}
    </div>
  )
}
