import { engineEndpoint } from '@src/lib/engineConnection/endpoint'
import type { KclVersion } from '@rust/kcl-lib/bindings/KclVersion'
import type { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import type {
  SceneConnection,
  ScenePresentation,
} from '@src/lib/kcl/scene/connection'
import { isErr } from '@src/lib/trap'
import { isArray, uuidv4 } from '@src/lib/utils'

export type ConnectionDisposition = 'drop' | 'handoff'

export interface SceneTransport {
  manager: ConnectionManager
  connection: SceneConnection
}

export interface SceneTransportLease extends SceneTransport {
  release: (
    cleanup: Promise<void>,
    disposition: ConnectionDisposition
  ) => Promise<void>
}

export interface SceneConnectionPolicy {
  acquire: (options: {
    signal: AbortSignal
    token: string | undefined
    presentation: ScenePresentation
    kclVersion?: KclVersion
    open: (signal: AbortSignal) => Promise<SceneTransport | Error>
  }) => Promise<SceneTransportLease | Error>
}

/** KCL retains one transport per presentation across file changes and React
 * remounts. Either the presentation or the extension can end its lifetime. */
export function createSceneHandoffs() {
  const extension = new AbortController()
  const policies = new WeakMap<AbortSignal, SceneConnectionPolicy>()
  return {
    forPresentation(lifetime: AbortSignal) {
      const existing = policies.get(lifetime)
      if (existing) return existing
      const policy = createSceneConnectionHandoff(
        AbortSignal.any([lifetime, extension.signal])
      )
      policies.set(lifetime, policy)
      return policy
    },
    dispose: () => extension.abort(),
  }
}

const handoffDeadlineMs = 3_000
const warmConnectionMs = 30_000

/**
 * Serializes access to one reusable engine connection across Modeling
 * instances. Each instance owns its runtime, viewport, and scene.
 * Detaching an instance can leave the connection available for its successor.
 */
export function createSceneConnectionHandoff(
  lifetime: AbortSignal
): SceneConnectionPolicy {
  let available = Promise.resolve()
  let transport: SceneTransport | undefined
  let ownerToken: string | undefined
  let expiry: ReturnType<typeof setTimeout> | undefined
  const drop = () => {
    clearTimeout(expiry)
    transport?.connection.dispose()
    transport = undefined
    ownerToken = undefined
    lifetime.removeEventListener('abort', drop)
  }
  function lease(
    leased: SceneTransport,
    done: () => void
  ): SceneTransportLease {
    let releasing: Promise<void> | undefined
    async function release(
      cleanup: Promise<void>,
      disposition: ConnectionDisposition
    ) {
      try {
        if (disposition === 'drop' || lifetime.aborted) {
          drop()
          // Unblock the next file immediately. Only the outgoing owner waits for cleanup.
          return cleanup
        }
        const ready = await prepareForHandoff(leased, cleanup)
        if (!ready || lifetime.aborted) return drop()
        // zds-performance-exception: resource-cleanup -- Close a warm connection if no modeling view claims it.
        expiry = setTimeout(drop, warmConnectionMs)
      } finally {
        done()
      }
    }
    return {
      ...leased,
      release: (cleanup, disposition) =>
        (releasing ??= release(cleanup, disposition)),
    }
  }
  return {
    async acquire({ signal, token, presentation, kclVersion, open }) {
      const cancelled = new Error('The KCL scene closed while opening')
      const openingSignal = AbortSignal.any([signal, lifetime])
      if (openingSignal.aborted) return cancelled
      const previous = available
      const done = Promise.withResolvers<undefined>()
      available = previous.then(() => done.promise)
      const interrupted = Promise.withResolvers<undefined>()
      const onAbort = () => interrupted.resolve(undefined)
      openingSignal.addEventListener('abort', onAbort, {
        once: true,
      })
      await Promise.race([previous, interrupted.promise])
      openingSignal.removeEventListener('abort', onAbort)
      let handedOff = false
      try {
        if (openingSignal.aborted) return cancelled
        clearTimeout(expiry)
        if (
          transport &&
          (!transport.manager.isReady ||
            transport.connection.id !== transport.manager.connection?.id ||
            (presentation === 'streamed' &&
              !transport.manager.connection.connected) ||
            transport.connection.presentation !== presentation ||
            ownerToken !== token ||
            engineEndpoint(transport.manager.connection.url) !==
              engineEndpoint(
                transport.manager.generateWebsocketURL(
                  presentation === 'local',
                  kclVersion
                )
              ))
        )
          drop()
        if (!transport) {
          const opening = new AbortController()
          const cancelOpening = () => opening.abort()
          openingSignal.addEventListener('abort', cancelOpening, { once: true })
          try {
            const opened = await open(opening.signal)
            if (isErr(opened)) return opened
            if (openingSignal.aborted) {
              opened.connection.dispose()
              return cancelled
            }
            transport = opened
            ownerToken = token
            lifetime.addEventListener('abort', drop, { once: true })
          } finally {
            openingSignal.removeEventListener('abort', cancelOpening)
          }
        }
        handedOff = true
        return lease(transport, () => done.resolve(undefined))
      } finally {
        if (!handedOff) done.resolve(undefined)
      }
    },
  }
}

async function prepareForHandoff(
  { manager, connection }: SceneTransport,
  cleanup: Promise<void>
) {
  const deadline = Promise.withResolvers<boolean>()
  // zds-performance-exception: network-deadline -- Abandon a stalled engine handoff instead of blocking the next view.
  const timer = setTimeout(() => deadline.resolve(false), handoffDeadlineMs)
  const reset = async () => {
    await cleanup
    await manager.drainPendingCommands()
    if (!manager.isReady || manager.connection?.id !== connection.id)
      return false
    // A parse failure can occur before the incoming runtime sends any engine
    // commands. Clear the outgoing geometry before exposing the transport.
    const response = await connection.send(
      {
        type: 'modeling_cmd_req',
        cmd_id: uuidv4(),
        cmd: { type: 'scene_clear_all' },
      },
      true
    )
    const result = isArray(response) ? response[0] : response
    if (result?.success !== true) return false
    manager.clearSceneHistory()
    return true
  }
  try {
    return await Promise.race([reset().catch(() => false), deadline.promise])
  } finally {
    clearTimeout(timer)
  }
}
