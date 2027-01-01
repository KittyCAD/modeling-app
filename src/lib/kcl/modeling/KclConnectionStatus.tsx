import { useSignals } from '@preact/signals-react/runtime'
import { ConnectionRecovery } from '@src/components/ConnectionRecovery'
import Loading from '@src/components/Loading'
import { EngineConnectionErrorKind } from '@src/lib/engineConnection/utils'
import { SceneDisconnected } from '@src/lib/kcl/scene/recovery'
import type { KclSession } from '@src/lib/kcl/modeling/session'

/** Adapts this session's connection state to the shared `Loading`/`ConnectionRecovery` views; retry calls `session.reconnect`. */
export function KclConnectionStatus({
  session,
}: {
  session: Pick<KclSession, 'state' | 'reconnect'>
}) {
  useSignals()
  const state = session.state.value
  if (state.type === 'idle')
    return (
      <ConnectionRecovery
        title="Scene paused"
        paused
        description="Move the pointer over the scene or select Reconnect to resume."
        onReconnect={session.reconnect}
        className="body-bg absolute inset-0 z-50"
      />
    )
  if (state.type === 'error')
    return (
      <ConnectionRecovery
        title={state.error.message}
        description={
          state.error instanceof SceneDisconnected &&
          state.error.details.connectionErrorKind ===
            EngineConnectionErrorKind.UnsupportedVideoCodec
            ? 'To view this model, open User settings, choose Modeling and turn on Use Local Renderer. Streaming requires a browser with H.264 support.'
            : undefined
        }
        onReconnect={session.reconnect}
        className="body-bg absolute inset-0 z-50"
      />
    )
  if (state.type === 'connecting')
    return (
      <Loading dataTestId="loading-engine" className="absolute inset-0 z-50">
        Connecting and setting up scene...
      </Loading>
    )
  return null
}
