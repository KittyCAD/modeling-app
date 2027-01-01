import type {
  AreaLookup,
  TurnCommand,
  ProjectClientCommands,
} from '@src/lib/clientCommands/registry/contract'
import {
  ClientCommandError,
  createClientCommands,
  type ApplicationAutomation,
  type ApplicationAction,
} from '@src/lib/clientCommands/transport'

/** Bind one advertised catalog to its caller and providers. A replaced provider
 * cannot inherit a request that the user approved on an older connection. */
export function catalog(
  context: Omit<Parameters<ProjectClientCommands['connect']>[0], 'automation'>,
  provider: ProjectClientCommands | undefined,
  lookups: readonly AreaLookup[],
  conversation: string,
  commands: readonly TurnCommand[] = []
) {
  commands = commands.filter(
    (item) => item.available?.(context.opening) !== false
  )
  let active:
    | {
        lifetime: AbortController
        projectId: string
        record?: (action: ApplicationAction) => void
      }
    | undefined
  const automation: ApplicationAutomation = {
    conversation: () => conversation,
    isCurrent: context.isCurrent,
    proactive: () => false,
    acceptTab() {},
    get record() {
      const owner = active
      return (action: ApplicationAction) => {
        if (owner && active === owner && context.isCurrent())
          owner.record?.(action)
      }
    },
    commands: [...lookups, ...commands].map((item) => item.command),
    async execute(request, next, connected, requestId) {
      const owner = active
      const valid = () => connected() && context.isCurrent() && owner === active
      if (!valid()) return new ClientCommandError('The project changed.')
      const operation = commands.find(
        (item) => item.command.id === request.command_id
      )
      if (operation) {
        if (!owner || !requestId)
          return new ClientCommandError('No active turn.')
        const result = await operation.execute({
          ...context,
          isCurrent: valid,
          requestId,
          turn: owner.lifetime.signal,
          projectId: owner.projectId,
          args: request.arguments,
        })
        return valid() ? result : new ClientCommandError('The turn ended.')
      }
      const source = lookups.find(
        (item) => item.command.id === request.command_id
      )
      if (source) {
        const response = await source.lookup(request.arguments)
        if (!valid()) return new ClientCommandError('The project changed.')
        if (response instanceof Error) return response
        return { ...response.result, displayed: false }
      }
      if (!provider || !request.command_id.startsWith('workspaces.'))
        return new ClientCommandError('Unknown command.')
      if (request.command_id !== 'workspaces.inspect') {
        if (
          request.arguments.intent !== 'explicit' ||
          !context.confirm(
            'Allow ' +
              request.command_id +
              ' in this project?\n' +
              JSON.stringify(request.arguments, null, 2)
          )
        )
          return new ClientCommandError('Workspace change declined.')
      }
      if (!valid()) return new ClientCommandError('The project changed.')
      return next()
    },
  }
  const transport =
    provider?.connect({ ...context, automation }) ??
    createClientCommands(
      [],
      async () => new ClientCommandError('Unknown command.'),
      context.getApiToken,
      'Lookup failed.',
      automation
    )
  return {
    ...transport,
    beginTurn(
      projectId?: string,
      record?: (action: ApplicationAction) => void
    ) {
      active?.lifetime.abort()
      active = projectId
        ? { lifetime: new AbortController(), projectId, record }
        : undefined
      transport.beginTurn?.()
    },
    endTurn() {
      active?.lifetime.abort()
      active = undefined
      transport.endTurn?.()
    },
  }
}
