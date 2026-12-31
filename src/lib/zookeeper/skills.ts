import { Decoration, EditorView } from '@codemirror/view'
import type { ComposerBehavior } from '@src/lib/composer/registry/contract'
import {
  isResourceName,
  type ResourceDirectory,
} from '@src/lib/resources/directory'

export const skillsNamespace = 'zookeeper.skills'
const token = /(?:^|\s)\$((?:project:)?[a-zA-Z0-9_-]+)(?![a-zA-Z0-9_:-])/g

/** Keep references editable. Only resolve a skill when sending a message. */
export function skillBehavior(
  names: readonly string[],
  directory: Pick<ResourceDirectory, 'read'>,
  project?: {
    names: readonly string[]
    directory: Pick<ResourceDirectory, 'read'>
  }
): ComposerBehavior {
  const available = new Set([
    ...names,
    ...(project?.names.map((name) => 'project:' + name) ?? []),
  ])
  const decoration = Decoration.mark({ class: 'cm-composer-chip' })
  return {
    id: skillsNamespace,
    surface: 'conversation',
    references: Array.from(available, (name) => ({
      token: '$' + name,
      descriptions: [name.replace(/^project:/, '').replace(/[-_]+/g, ' ')],
    })),
    extensions: [
      EditorView.decorations.compute(['doc'], (state) => {
        const ranges = []
        for (const match of state.doc.toString().matchAll(token)) {
          if (!available.has(match[1])) continue
          const end = match.index + match[0].length
          ranges.push(decoration.range(end - match[1].length - 1, end))
        }
        return Decoration.set(ranges)
      }),
    ],
    actions({ text, insert }) {
      const prefix = text.match(/(?:^|\s)\$((?:project:)?[a-zA-Z0-9_-]*)$/)?.[1]
      if (prefix === undefined || available.has(prefix)) return []
      return Array.from(available)
        .filter((name) => name.startsWith(prefix))
        .map((name) => ({
          id: 'skill:' + name,
          label: '$' + name,
          description: name.startsWith('project:')
            ? 'Include project instructions with your message'
            : 'Include personal instructions with your message',
          run: () => {
            insert(text.length - prefix.length, text.length, name + ' ')
            return false
          },
        }))
    },
    async prepare(text) {
      const references = new Set(
        Array.from(text.matchAll(token), (match) => match[1]).filter((name) =>
          available.has(name)
        )
      )
      let prompt = text
      for (const name of references) {
        const file = name.replace(/^project:/, '') + '.md'
        if (!isResourceName(file))
          return Promise.reject(new Error('Invalid skill name'))
        const instructions = name.startsWith('project:')
          ? await project?.directory.read(file)
          : await directory.read(file)
        if (!instructions?.trim())
          return Promise.reject(
            new Error('Cannot read $' + name + '. Check your skills.')
          )
        prompt += '\n\nInstructions for $' + name + ':\n' + instructions
      }
      return prompt
    },
  }
}
