import { contribute, factory } from 'plankton'
import {
  findHomeProjectByPath,
  getHomeProjectDisplayName,
} from '@src/lib/homeProjects'
import { observations as homeProjects } from '@src/registry/contracts/homeProjects'
import { effect, type ReadonlySignal } from '@preact/signals-core'
import {
  type TurnCommand,
  turnCommandsFacet,
} from '@src/lib/clientCommands/registry/contract'
import { ClientCommandError } from '@src/lib/clientCommands/transport'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'

/** Only the first reply to a project-creating prompt can replace its temporary title.
 * The grant expires on cancellation, failed delivery, or the end of that reply. */
function namingGrants() {
  const grants = new WeakMap<OpenProjectSession, string>()
  return {
    allow(
      this: void,
      opening: OpenProjectSession,
      title: string,
      chat: {
        busy: ReadonlySignal<boolean>
        answering: ReadonlySignal<boolean>
      }
    ) {
      if (!chat.busy.peek()) return
      grants.set(opening, title)
      let started = false
      const stop = effect(() => {
        if (chat.answering.value) started = true
        else if (started || !chat.busy.value) {
          grants.delete(opening)
          stop()
        }
      })
    },
    grants,
  }
}

export const projectNaming = factory({
  dependencies: { projects: homeProjects },
  create({ projects }) {
    const { grants, allow } = namingGrants()
    const command: TurnCommand = {
      available: (opening) => grants.has(opening),
      command: {
        id: 'project.describe',
        title: 'Name the new project',
        description:
          'Call once on this first turn to give the new design a short descriptive title based on the request. Omit personal information and secrets.',
        input_schema: {
          type: 'object',
          properties: { title: { type: 'string' } },
          required: ['title'],
          additionalProperties: false,
        },
      },
      async execute({ args, opening, isCurrent }) {
        const expected = grants.get(opening)
        const title = typeof args.title === 'string' ? args.title.trim() : ''
        if (
          Object.keys(args).length !== 1 ||
          !title ||
          title.length > 80 ||
          /[\\/\p{Cc}]/u.test(title) ||
          title === '.' ||
          title === '..'
        )
          return new ClientCommandError(
            'Provide a short project title without path separators.'
          )
        const { contents, metadata } = opening.project.peek()
        const entry = findHomeProjectByPath(
          projects.homeProjectEntriesFacet.peek(),
          contents.path
        )
        const actions = projects.homeProjectActionsService.current.peek()
        if (
          !expected ||
          !isCurrent() ||
          opening.signal.aborted ||
          !metadata.readWriteAccess ||
          metadata.title !== expected ||
          !entry ||
          getHomeProjectDisplayName(entry) !== expected ||
          !actions?.canRename(entry)
        )
          return new ClientCommandError(
            'This project is no longer available for automatic naming.'
          )
        grants.delete(opening)
        try {
          await actions.rename(entry, title, { notify: false })
        } catch {
          return new ClientCommandError(
            'Could not save the project title. Continue with the design.'
          )
        }
        return { title }
      },
    }
    return {
      exports: { allow },
      items: [contribute(turnCommandsFacet, () => command)],
    }
  },
})
