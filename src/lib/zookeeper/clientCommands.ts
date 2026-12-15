import { effect, type ReadonlySignal } from '@preact/signals-core'
import { isRecord } from '@src/lib/utils'

/** Only explicit command failures are safe to send back to the model. */
export class ClientCommandError extends Error {}

export interface ClientCommand {
  definition: {
    id: string
    title: string
    description: string
    input_schema: object
  }
  execute(args: Record<string, unknown>, signal: AbortSignal): Promise<unknown>
}

/** Each socket receives a complete catalog. Removing a provider revokes outstanding work. */
export function createClientCommands(
  commands: ReadonlySignal<readonly ClientCommand[]>,
  getApiToken: () => string
) {
  let activeSocket: WebSocket | undefined
  let stop: (() => void) | undefined
  let revision = 1
  let lifetime = new AbortController()
  return {
    advertise(ws: WebSocket) {
      stop?.()
      activeSocket = ws
      revision = 0
      const unsubscribe = effect(() => {
        const catalog = commands.value
        revision++
        ws.send(
          JSON.stringify({
            type: 'update_client_command_schema',
            protocol_version: 1,
            revision,
            commands: catalog.map((c) => c.definition),
          })
        )
        const owner = new AbortController()
        lifetime = owner
        return () => owner.abort()
      })
      const close = () => {
        unsubscribe()
        ws.removeEventListener?.('close', close)
      }
      ws.addEventListener?.('close', close)
      stop = close
    },
    handleRequest(ws: WebSocket, message: unknown) {
      if (!isRecord(message) || !isRecord(message.client_command_request))
        return false
      const request = message.client_command_request
      const { request_id, catalog_revision, command_id } = request
      if (
        typeof request_id !== 'string' ||
        !request_id ||
        request_id.length > 200 ||
        typeof catalog_revision !== 'number' ||
        typeof command_id !== 'string' ||
        !isRecord(request.arguments)
      )
        return false
      if (activeSocket && ws !== activeSocket) return true
      const token = getApiToken()
      const reply = (data: object) => {
        if (
          ws.readyState === WebSocket.OPEN &&
          (!activeSocket || ws === activeSocket)
        )
          ws.send(
            JSON.stringify({
              type: 'client_command_response',
              request_id,
              catalog_revision,
              ...data,
            })
          )
      }
      const command = commands
        .peek()
        .find((c) => c.definition.id === command_id)
      if (catalog_revision !== revision || !command) {
        reply({
          status: 'rejected',
          error:
            catalog_revision !== revision
              ? 'The command catalog changed.'
              : 'Unknown client command.',
        })
        return true
      }
      const signal = lifetime.signal
      void command.execute(request.arguments, signal).then(
        (result) => {
          if (signal.aborted)
            reply({
              status: 'cancelled',
              error: 'The command catalog changed.',
            })
          else if (token !== getApiToken())
            reply({
              status: 'rejected',
              error: 'The account changed. Search again.',
            })
          else reply({ status: 'succeeded', result })
        },
        (error: unknown) =>
          reply({
            status: signal.aborted ? 'cancelled' : 'rejected',
            error:
              error instanceof ClientCommandError
                ? error.message
                : 'Client command failed.',
          })
      )
      return true
    },
  }
}

export type ClientCommandTransport = ReturnType<typeof createClientCommands>
