import { facet } from '../core/architecture.ts'

export interface Command {
  readonly id: string
  readonly title: string
  readonly keywords?: readonly string[]
  readonly disabled?: boolean
  readonly hidden?: boolean
  readonly run: () => Promise<void> | void
}

export const commands = facet((items: readonly Command[]): ReadonlyMap<string, Command> => {
  const index = new Map<string, Command>()
  for (const command of items) {
    if (index.has(command.id)) throw new Error(`Duplicate command: ${command.id}`)
    index.set(command.id, command)
  }
  return index
})

export function findCommands(index: ReadonlyMap<string, Command>, query: string) {
  const terms = query.toLowerCase().trim().split(/\s+/)
  return [...index.values()].filter((command) => {
    if (command.disabled || command.hidden) return false
    const searchable = [command.title, ...(command.keywords ?? [])].join(' ').toLowerCase()
    return terms.every((term) => searchable.includes(term))
  })
}
