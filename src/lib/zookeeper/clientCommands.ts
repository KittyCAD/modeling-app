import type { ReadonlySignal } from '@preact/signals-core'
import type { TurnInstructions } from '@src/lib/zookeeper/applicationContext'
import { isRecord } from '@src/lib/utils'

/** Only errors intended for the remote caller may cross the socket. */
export class ClientCommandError extends Error {}

export type ClientCommandDefinition = {
  id: string
  title: string
  description: string
  input_schema: {
    type: 'object'
    properties: Record<
      string,
      {
        type: 'string' | 'integer'
        minimum?: number
        pattern?: string
      }
    >
    required: readonly string[]
    additionalProperties: false
  }
}

export type ApplicationAction = {
  label: string
  undo?: () => boolean | Promise<boolean>
  canUndo?: () => boolean
}

export interface ApplicationAutomation {
  conversation(): string
  proactive(): boolean
  isCurrent(): boolean
  acceptTab(): void
  record(action: ApplicationAction): void
  commands?: readonly ClientCommandDefinition[]
  execute?(
    request: ClientRequest,
    next: () => Promise<unknown>,
    connected: () => boolean,
    requestId?: string
  ): Promise<unknown>
}

/**
 * Client-only facts about the submitted prompt. These stay with the queued
 * message and never come from the model's command arguments.
 */
export interface ClientTurnContext {
  readonly initialTitle: string
}

export interface ClientCommandTransport {
  readonly accountId?: ReadonlySignal<string | undefined>
  snapshot?(): Record<string, unknown> | undefined
  beginTurn?(turnContext?: ClientTurnContext): string[]
  endTurn?(): void
  openArea?(
    areaId: string,
    intent: 'explicit' | 'standing' | 'proactive'
  ): Promise<unknown>
  prepareTurn?(
    correlationId: string,
    conversationId: string,
    projectId?: string,
    turnContext?: ClientTurnContext
  ): Promise<TurnInstructions>
  advertise(ws: WebSocket): void
  handleRequest(ws: WebSocket, message: unknown): boolean
}

export type ClientRequest = {
  command_id: string
  arguments: Record<string, unknown>
}

export interface ClientCommandGroup {
  /** Reset per-turn permissions and optionally supply guidance for this request. */
  beginTurn?(turnContext?: ClientTurnContext): string | undefined
  commands: readonly ClientCommandDefinition[]
  execute: (request: ClientRequest) => Promise<unknown>
}

/** The server expects a single catalog and revision for each socket. */
export function connectClientCommands(
  groups: readonly ClientCommandGroup[],
  getApiToken: () => string,
  automation?: ApplicationAutomation
) {
  const commands = groups.flatMap((group) => group.commands)
  const transport = createClientCommands(
    commands,
    async (request) => {
      const owners = groups.filter((group) =>
        group.commands.some((command) => command.id === request.command_id)
      )
      if (owners.length !== 1)
        return new ClientCommandError('Unknown or ambiguous client command.')
      return owners[0].execute(request)
    },
    getApiToken,
    'Could not complete the Workspace command.',
    automation
  )
  return {
    ...transport,
    beginTurn: (turnContext?: ClientTurnContext) =>
      groups.flatMap((group) => group.beginTurn?.(turnContext) ?? []),
  }
}

export function createClientCommands(
  commands: readonly ClientCommandDefinition[],
  execute: (request: ClientRequest) => Promise<unknown>,
  getApiToken: () => string,
  fallback: string,
  automation?: ApplicationAutomation
): ClientCommandTransport {
  const revision = 1
  let activeSocket: WebSocket | undefined
  let advertisedToken: string | undefined
  return {
    advertise(ws) {
      activeSocket = ws
      advertisedToken = getApiToken()
      ws.send(
        JSON.stringify({
          type: 'update_client_command_schema',
          protocol_version: 1,
          revision,
          commands: [...commands, ...(automation?.commands ?? [])],
        })
      )
    },
    handleRequest(ws, message) {
      if (!isRecord(message) || !isRecord(message.client_command_request))
        return false
      const {
        request_id,
        catalog_revision,
        command_id,
        arguments: args,
      } = message.client_command_request
      if (
        typeof request_id !== 'string' ||
        !request_id ||
        request_id.length > 200 ||
        typeof catalog_revision !== 'number' ||
        typeof command_id !== 'string' ||
        !isRecord(args)
      )
        return false
      const connected = () =>
        ws.readyState === WebSocket.OPEN &&
        (!activeSocket || activeSocket === ws)
      if (!connected()) return true
      const token = getApiToken()
      const respond = (response: object) => {
        if (!connected()) return
        ws.send(
          JSON.stringify({
            type: 'client_command_response',
            request_id,
            catalog_revision,
            ...response,
          })
        )
      }
      async function run(request: ClientRequest, requestId: string) {
        if (catalog_revision !== revision)
          return new ClientCommandError('The command catalog changed.')
        if (advertisedToken !== undefined && advertisedToken !== token)
          return new ClientCommandError('The account changed. Reconnect.')
        const result = automation?.execute
          ? await automation.execute(
              request,
              () => execute(request),
              () => connected() && token === getApiToken(),
              requestId
            )
          : await execute(request)
        if (token !== getApiToken())
          return new ClientCommandError('The account changed. Search again.')
        return result
      }
      void run({ command_id, arguments: args }, request_id).then(
        (result) =>
          respond(
            result instanceof ClientCommandError
              ? { status: 'rejected', error: result.message }
              : { status: 'succeeded', result }
          ),
        (error: unknown) =>
          respond({
            status: 'rejected',
            error:
              error instanceof ClientCommandError ? error.message : fallback,
          })
      )
      return true
    },
  }
}
