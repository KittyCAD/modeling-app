import { useSignals } from '@preact/signals-react/runtime'
import { ConnectionRecovery } from '@src/components/ConnectionRecovery'
import Loading from '@src/components/Loading'
import type { KclSession } from '@src/lib/kcl/modeling/session'

/** Adapts this session's connection state to the shared `Loading`/`ConnectionRecovery` views; retry calls `session.reconnect`. */
export function KclConnectionStatus({
  session,
  showingPreview = false,
}: {
  session: Pick<KclSession, 'state' | 'reconnect'>
  showingPreview?: boolean
}) {
  useSignals()
  const state = session.state.value
  const recoveryClass = showingPreview
    ? 'body-bg absolute bottom-4 left-4 z-50 max-h-[80%] rounded border b-4'
    : 'body-bg absolute inset-0 z-50'
  if (state.type === 'idle')
    return (
      <ConnectionRecovery
        title="Scene paused"
        onReconnect={session.reconnect}
        className={recoveryClass}
      />
    )
  if (state.type === 'error')
    return (
      <ConnectionRecovery
        title={state.error.message}
        onReconnect={session.reconnect}
        className={recoveryClass}
      />
    )
  if (state.type === 'connecting' && !showingPreview)
    return (
      <Loading dataTestId="loading-engine" className="absolute inset-0 z-50">
        Connecting and setting up scene...
      </Loading>
    )
  return null
}
