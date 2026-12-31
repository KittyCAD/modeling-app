import { factory } from 'plankton'
import { observe, observeService } from '@src/registry/inputs'
import { catalog } from '@src/lib/clientCommands/catalog'
import {
  areaLookupsFacet,
  turnCommandsFacet,
  projectClientCommandsService,
} from '@src/lib/clientCommands/registry/contract'
import {
  projectSessionService,
  type OpenProjectSession,
} from '@src/lib/projectSession/next/contract'
import { authService } from '@src/lib/auth/registry/contract'

export const tools = factory({
  dependencies: {
    operations: observe(turnCommandsFacet),
    lookups: observe(areaLookupsFacet),
    workspaces: observeService(projectClientCommandsService),
    projects: observeService(projectSessionService),
    auth: observeService(authService),
  },
  create({ operations, lookups, workspaces, projects, auth }) {
    return {
      exports: (
        opening: OpenProjectSession,
        id: string,
        live: () => boolean
      ) => {
        const provider = workspaces.current.peek()
        const sources = lookups.peek()
        const commands = operations.peek()
        if (!provider && !sources.length && !commands.length) return
        const getApiToken = () => auth.current.peek()?.token.peek() ?? ''
        const token = getApiToken()
        return catalog(
          {
            opening,
            getApiToken,
            isCurrent: () =>
              !!token &&
              token === getApiToken() &&
              live() &&
              !opening.signal.aborted &&
              projects.current.peek()?.currentSession.peek() === opening &&
              provider === workspaces.current.peek() &&
              sources === lookups.peek() &&
              commands === operations.peek(),
            confirm: (message) => window.confirm(message),
          },
          provider,
          sources,
          id,
          commands
        )
      },
    }
  },
})
