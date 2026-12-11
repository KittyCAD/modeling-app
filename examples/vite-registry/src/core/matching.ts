import { facet } from './architecture.ts'

export interface MatchCandidate<Rule> {
  readonly id: string
  readonly matches: Rule
  readonly priority?: number
}

/** Keep contributed capabilities addressable by ID and order automatic matches by priority. */
export function matcherFacet<Candidate extends MatchCandidate<unknown>>() {
  return facet((candidates: readonly Candidate[]): readonly Candidate[] => {
    const ids = new Set<string>()
    for (const { id } of candidates) {
      if (ids.has(id)) throw new Error(`Duplicate matcher: ${id}`)
      ids.add(id)
    }
    return [...candidates].sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0))
  })
}

export async function selectMatcher<Candidate extends MatchCandidate<unknown>>(
  candidates: readonly Candidate[],
  matches: (candidate: Candidate) => boolean | Promise<boolean>,
  signal: AbortSignal,
  ascribed?: string,
): Promise<Candidate | undefined> {
  signal.throwIfAborted()
  if (ascribed !== undefined) {
    const selected = candidates.find(({ id }) => id === ascribed)
    if (!selected) throw new Error(`Unknown workspace type: ${ascribed}`)
    return selected
  }
  for (const candidate of candidates) {
    const accepted = await matches(candidate)
    signal.throwIfAborted()
    if (accepted) return candidate
  }
}
