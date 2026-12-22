import {
  isResourceName,
  type ResourceDirectory,
} from '@src/lib/resources/directory'
import {
  ClientCommandError,
  type ClientCommandGroup,
} from '@src/lib/zookeeper/clientCommands'
import type { ProjectCommandContext } from '@src/lib/zookeeper/registry/contract'

const pattern = '^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$'
const validName = new RegExp(pattern)
type Scope = 'user' | 'project'

/** The model proposes the destination. Only the client resolves paths and approves persistence. */
export function skillCommands(
  context: ProjectCommandContext,
  directory: (scope: Scope) => Pick<ResourceDirectory, 'create'> | undefined,
  refresh: () => void
): ClientCommandGroup {
  return {
    commands: [
      {
        id: 'skills.create',
        title: 'Create a Zookeeper skill',
        description:
          'When the user asks to save reusable instructions, propose a new skill. Choose scope user for personal preferences across projects or project for rules specific to this project. Honor an explicit scope. Use a short name without $ or a file extension. Write concise standalone Markdown instructions (max 4000 characters), without secrets. The user reviews before saving. Never overwrite an existing skill.',
        input_schema: {
          type: 'object',
          properties: {
            scope: { type: 'string', pattern: '^(user|project)$' },
            name: { type: 'string', pattern },
            instructions: { type: 'string' },
          },
          required: ['scope', 'name', 'instructions'],
          additionalProperties: false,
        },
      },
    ],
    async execute({ arguments: args }) {
      const { scope, name, instructions } = args
      const file = typeof name === 'string' ? name + '.md' : ''
      if (
        Object.keys(args).length !== 3 ||
        (scope !== 'user' && scope !== 'project') ||
        typeof name !== 'string' ||
        !validName.test(name) ||
        !isResourceName(file) ||
        typeof instructions !== 'string' ||
        !instructions.trim() ||
        instructions.length > 4000 ||
        instructions.includes('\0')
      ) {
        return new ClientCommandError(
          'Supply scope user or project, a portable skill name and 1–4000 characters of instructions.'
        )
      }
      const { opening } = context
      const valid = () =>
        context.isCurrent() &&
        !opening.signal.aborted &&
        (scope === 'user' || opening.project.peek().metadata.readWriteAccess)
      if (!valid())
        return new ClientCommandError(
          'The selected project is unavailable or read-only.'
        )
      const target = directory(scope)
      if (!target)
        return new ClientCommandError('Skill storage is unavailable.')
      const reference = (scope === 'project' ? '$project:' : '$') + name
      const location =
        scope === 'project'
          ? 'project “' +
            opening.project.peek().metadata.title +
            '” (visible to anyone with these files)'
          : 'your personal skills on this device (all projects)'
      const body = instructions.trim()
      if (
        !context.confirm(
          'Save ' + reference + ' to ' + location + '?\n\n' + body
        )
      )
        return new ClientCommandError('Skill creation cancelled.')
      if (!valid())
        return new ClientCommandError('The project changed. Try again.')
      try {
        if (!(await target.create(file, body + '\n')))
          return new ClientCommandError(
            'A skill with this name already exists in that scope. Choose another name.'
          )
      } catch {
        return new ClientCommandError(
          'Could not save the skill. Check storage permissions.'
        )
      }
      refresh()
      return { scope, name, reference }
    },
  }
}
