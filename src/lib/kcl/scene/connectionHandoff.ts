import type { KclVersion } from '@rust/kcl-lib/bindings/KclVersion'
import type { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import type {
  SceneConnection,
  ScenePresentation,
} from '@src/lib/kcl/scene/connection'
import { isErr } from '@src/lib/trap'
import { uuidv4 } from '@src/lib/utils'

export interface SceneTransport {
  manager: ConnectionManager
  connection: SceneConnection
}

export interface SceneTransportLease extends SceneTransport {
  release: (cleanup: Promise<void>, keepWarm: boolean) => Promise<void>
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

const handoffDeadlineMs = 3_000
const warmConnectionMs = 30_000

/**
 * The default layout displays one Modeling viewport at a time. Its leases
 * serialize access to one transport for that project; each lease still builds
 * and retires its own runtime, viewport, and scene.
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
        const leased = transport
        let releasing: Promise<void> | undefined
        handedOff = true
        return {
          ...leased,
          release(cleanup, keepWarm) {
            releasing ??= (async () => {
              try {
                if (
                  keepWarm &&
                  !lifetime.aborted &&
                  (await prepareForHandoff(leased, cleanup))
                ) {
                  if (!lifetime.aborted)
                    expiry = setTimeout(drop, warmConnectionMs)
                } else {
                  drop()
                  if (!keepWarm) await cleanup
                }
              } finally {
                done.resolve(undefined)
              }
            })()
            return releasing
          },
        }
      } finally {
        if (!handedOff) done.resolve(undefined)
      }
    },
  }
}

function engineEndpoint(url: string) {
  const endpoint = new URL(url)
  endpoint.searchParams.delete('video_res_width')
  endpoint.searchParams.delete('video_res_height')
  return endpoint.href
}

async function prepareForHandoff(
  { manager, connection }: SceneTransport,
  cleanup: Promise<void>
) {
  const deadline = Promise.withResolvers<boolean>()
  const timer = setTimeout(() => deadline.resolve(false), handoffDeadlineMs)
  const reset = async () => {
    await cleanup
    await Promise.allSettled(
      Object.values(manager.pendingCommands).map(({ promise }) => promise)
    )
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
    manager.clearCommandLogs()
    manager.responseMap = {}
    return response !== null
  }
  try {
    return await Promise.race([reset().catch(() => false), deadline.promise])
  } finally {
    clearTimeout(timer)
  }
}
