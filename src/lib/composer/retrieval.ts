import type { Command } from '@src/lib/commandTypes'
import type {
  Documents,
  SemanticSearch,
} from '@src/lib/semanticSearch/registry/contract'

export function descriptions(command: Command) {
  return [
    ...new Set(
      [
        String(command.displayName || command.name),
        command.description ?? '',
        ...(command.examples ?? []),
      ].filter(Boolean)
    ),
  ]
}

export function ranked(scores: readonly number[], floor = 0) {
  return scores
    .map((score, index) => ({ score, index }))
    .filter((x) => x.score >= floor)
    .sort((a, b) => b.score - a.score)
}

export function clauses(text: string) {
  return text
    .trim()
    .split(/\s+(?:and\s+)?then\s+|\s*→\s*/i)
    .map((x) => x.trim())
}

const literal = /([+-]?(?:\d*\.)?\d+)\s*(mm|cm|in|ft|m|deg|°)(?!\w)/gi
export function argumentHint(text: string, command: Command) {
  const arg = command.previewArgument
  const matches = Array.from(text.matchAll(literal))
  if (
    !arg ||
    matches.length !== 1 ||
    /\d/.test(text.replace(literal, '')) ||
    !command.args ||
    !Object.hasOwn(command.args, arg.key)
  )
    return
  const [, number, unit] = matches[0]
  if ((arg.kind === 'angle') !== /^(deg|°)$/i.test(unit)) return
  return { key: arg.key, value: number + unit }
}

export async function retrieve(
  search: SemanticSearch,
  text: string,
  docs: Documents
) {
  if (!shouldSuggest(text)) return []
  const parts = clauses(text)
  if (parts.length > 5 || parts.some((part) => !shouldSuggest(part))) return []
  return Promise.all(
    parts.map(async (part) => ({
      part,
      hits: ranked(
        await search.score(
          parts.length > 1 ? part.replace(literal, '') : part,
          docs
        ),
        0.55
      ),
    }))
  )
}
export type Retrieval = Awaited<ReturnType<typeof retrieve>>

// A question or negation often names exactly the command the user wants to discuss.
export function shouldSuggest(text: string) {
  const query = text.trim()
  return (
    query.length >= 3 &&
    query.length <= 240 &&
    !query.startsWith('/') &&
    !/[?$\n]/.test(query) &&
    !/^(?:what|why|how|when|where|which|explain|describe|is|are|tell me|do not|don't|never)\b/i.test(
      query
    )
  )
}

export function draftSteps(
  results: Retrieval,
  options: Command[],
  disabled: (command: Command) => boolean
) {
  if (results.length < 2) return []
  return results.map(({ part, hits }) => {
    const target = part.replace(literal, '').trim().toLowerCase()
    const exact = options.find(
      (c) => String(c.displayName || c.name).toLowerCase() === target
    )
    const [top, next] = hits
    const command =
      exact ??
      (top && top.score >= 0.6 && (!next || top.score - next.score >= 0.06)
        ? options[top.index]
        : undefined)
    if (!command || disabled(command)) return { part }
    return { part, command, argument: argumentHint(part, command) }
  })
}
