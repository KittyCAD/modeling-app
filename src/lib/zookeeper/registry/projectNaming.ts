import { contribute, factory } from 'plankton'
import {
  findHomeProjectByPath,
  getHomeProjectDisplayName,
} from '@src/lib/homeProjects'
import { observations as homeProjects } from '@src/registry/contracts/homeProjects'
import {
  projectCommandsFacet,
  type ProjectCommands,
} from '@src/lib/zookeeper/registry/contract'
import { ClientCommandError } from '@src/lib/zookeeper/clientCommands'

/** Only the prompt that created the project can replace its temporary title.
 * Never infer permission from a project name or the currently selected tab. */
export const projectNaming = factory({
  key: 'zookeeper.projectNaming',
  dependencies: { projects: homeProjects },
  create({ projects }) {
    const connect: ProjectCommands = ({ opening, isCurrent, automation }) => {
      let expected: string | undefined
      return {
        commands: [
          {
            id: 'project.describe',
            title: 'Name the new project',
            description:
              'Only when requested in the first turn of a new project, give the design a short title.',
            input_schema: {
              type: 'object',
              properties: { title: { type: 'string' } },
              required: ['title'],
              additionalProperties: false,
            },
          },
        ],
        beginTurn(context) {
          expected = context?.initialTitle
          if (expected)
            return 'Call project.describe once now to name this new project. Choose a short descriptive title based on the first user request. Omit personal information and secrets.'
        },
        async execute({ arguments: args }) {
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
          expected = undefined
          try {
            await actions.rename(entry, title, { notify: false })
          } catch {
            return new ClientCommandError(
              'Could not save the project title. Continue with the design.'
            )
          }
          automation?.record({ label: 'Named project ' + title })
          return { title }
        },
      }
    }
    return { items: [contribute(projectCommandsFacet, () => connect)] }
  },
})
