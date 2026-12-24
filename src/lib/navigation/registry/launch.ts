import { contract, Facet } from 'plankton'

/** A feature owns these keys for one instruction. Lower orders run first.
 * Matching is pure and cheap since link generation also strips instructions.
 * Decode only runs for the consumer of the current instruction. */
export type LaunchInstruction<T = unknown> = {
  keys: readonly string[]
  order: number
  matches: (params: URLSearchParams) => boolean
  decode: (params: URLSearchParams) => T
  /** Legacy command links put arguments in otherwise unclaimed fields. */
  takesArgument?: (key: string) => boolean
}

export function launchInstructions(items: readonly LaunchInstruction[]) {
  if (items.filter((item) => item.takesArgument).length > 1) {
    // eslint-disable-next-line suggest-no-throw/suggest-no-throw -- Only one owner can take unclaimed parameters.
    throw new Error('Multiple launch argument owners')
  }
  const keys = new Set<string>()
  for (const item of items) {
    for (const key of item.keys) {
      if (key.startsWith('ui.') || keys.has(key)) {
        // eslint-disable-next-line suggest-no-throw/suggest-no-throw -- Reject ambiguous ownership during assembly.
        throw new Error('Conflicting launch key: ' + key)
      }
      keys.add(key)
    }
  }
  return [...items].sort((a, b) => a.order - b.order)
}
export type LaunchInstructions = readonly LaunchInstruction[]
export const { launchFacet } = contract({
  launchFacet: new Facet<LaunchInstruction, LaunchInstructions>(
    'navigation.launch',
    launchInstructions
  ),
})
