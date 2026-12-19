import type { Command } from '@src/lib/commandTypes'

const normalize = (value: string) => value.trim().toLowerCase()

export function matchComposerCommands(
  commands: readonly Command[],
  prompt: string
) {
  const query = normalize(prompt)
  if (query.length < 2 || /[\r\n]/.test(prompt)) return []

  const exact: Command[] = []
  const completions: Command[] = []
  for (const command of commands) {
    const names = [String(command.name), command.displayName ?? ''].map(
      normalize
    )
    if (names.includes(query)) exact.push(command)
    else if (
      names.some((name) => name.startsWith(query) || name.includes(' ' + query))
    )
      completions.push(command)
  }
  return [...exact, ...completions].slice(0, 6)
}
